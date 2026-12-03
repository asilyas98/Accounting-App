// Books & Taxes — app UI
import './styles.css';
import { createClient } from '@supabase/supabase-js';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { RULES, YEARS, FILING, BIZ_CATS, PER_CATS, BIZC, PERC, BIZ_EXP_LINES, defaultProfile, n0, computeTax, fmt } from './engine.js';

const SB_URL = import.meta.env.VITE_SUPABASE_URL, SB_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const sb = SB_URL && SB_KEY ? createClient(SB_URL, SB_KEY, {auth:{persistSession:true, autoRefreshToken:true, detectSessionInUrl:true}}) : null;
const API_BASE = (import.meta.env.VITE_API_BASE || '').replace(/\/$/, '');
const SITE_URL = import.meta.env.VITE_SITE_URL || (Capacitor.isNativePlatform() ? '' : location.origin);




// ───────────────────────── Utilities ─────────────────────────
const $ = (s, r=document) => r.querySelector(s);
const esc = s => String(s==null?'':s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmtc = n => (n<0?'−':'') + '$' + Math.abs(n||0).toLocaleString('en-US',{minimumFractionDigits:2, maximumFractionDigits:2});
const pctf = n => (n*100).toFixed(1) + '%';
const uid = () => Math.random().toString(36).slice(2,10) + Date.now().toString(36).slice(-4);
const clone = o => JSON.parse(JSON.stringify(o));
const today = () => new Date().toISOString().slice(0,10);
const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function toast(msg, ms=2600){ const t=$('#toast'); t.textContent=msg; t.style.display='block'; clearTimeout(toast._t); toast._t=setTimeout(()=>t.style.display='none', ms); }
function modal(html, onMount){
  const root = $('#modalRoot');
  root.innerHTML = `<div class="modal-bg"><div class="modal" role="dialog" aria-modal="true">${html}</div></div>`;
  const close = () => root.innerHTML = '';
  root.querySelector('.modal-bg').addEventListener('mousedown', e => { if(e.target.classList.contains('modal-bg')) close(); });
  onMount && onMount(root.querySelector('.modal'), close);
  return close;
}
function confirmBox(text, okLabel='Confirm', danger=false){
  return new Promise(res => modal(`<p style="margin-top:0">${esc(text)}</p><div class="row" style="justify-content:flex-end"><button class="btn" data-x="no">Cancel</button><button class="btn ${danger?'danger':'primary'}" data-x="ok">${esc(okLabel)}</button></div>`,
    (m, close) => m.addEventListener('click', e => { const x=e.target.dataset.x; if(x){ close(); res(x==='ok'); } })));
}

// ───────────────────────── Storage (Supabase account or this device) ─────────────────────────
const LS_KEY = 'booksTaxes.v1';
const GUEST_KEY = 'booksTaxes.guest';
const Store = {
  mode:'loading', docs:{}, dirty:new Set(), queue:[], busy:false, readOnly:false, loaded:false, user:null,
  async startCloud(user){
    this.reset(); this.mode='cloud'; this.user=user; render();
    await this.reload(true);
    // Offer to move on-device books into the account the first time
    let local = {};
    try{ local = JSON.parse(localStorage.getItem(LS_KEY)||'{}')||{}; }catch(e){}
    if(Object.keys(this.docs).length===0 && Object.keys(local).length){
      if(await confirmBox('Copy the books saved on this device into your account?','Copy to account')){
        for(const [k,v] of Object.entries(local)){ this.docs[k]=v; this.touch(k); }
        render(); toast('Copying your books…');
      }
    }
  },
  async reload(first){
    if(this.mode!=='cloud' || this.dirty.size || this.queue.length) return;
    const {data, error} = await sb.from('docs').select('id, body');
    if(error){ console.warn(error); setStatus('Can’t reach your saved data — check your connection.','warn'); if(first){ this.loaded=true; render(); } return; }
    const next = Object.fromEntries((data||[]).map(r=>[r.id, r.body]));
    const changed = JSON.stringify(next) !== JSON.stringify(this.docs);
    this.docs = next; this.loaded = true; setStatus();
    if(first) render(); else if(changed) softRender();
  },
  useLocal(){
    this.reset(); this.mode='local';
    try{ this.docs = JSON.parse(localStorage.getItem(LS_KEY)||'{}') || {}; }catch(e){ this.docs={}; this.mode='memory'; }
    this.loaded=true; setStatus(); render();
  },
  reset(){ this.docs={}; this.mode='loading'; this.loaded=false; this.queue=[]; this.dirty.clear(); this.user=null; this.readOnly=false; },
  get(id, dflt){ if(!this.docs[id]) this.docs[id] = dflt ? dflt() : {}; return this.docs[id]; },
  touch(id){
    if(this.mode==='local'){ clearTimeout(this._lt); this._lt = setTimeout(()=>{ try{ localStorage.setItem(LS_KEY, JSON.stringify(this.docs)); }catch(e){ toast('Couldn’t save on this device.'); } }, 300); return; }
    if(this.mode!=='cloud') return;
    this.dirty.add(id); setStatus(); clearTimeout((this._t||(this._t={}))[id]);
    this._t[id] = setTimeout(()=>{ this.dirty.delete(id); if(!this.queue.includes(id)) this.queue.push(id); this.pump(); }, 500);
  },
  async writeOne(id){
    const body = this.docs[id];
    if(body && !body._deleted){
      const {error} = await sb.from('docs').upsert({user_id:this.user.id, id, body:clone(body), updated_at:new Date().toISOString()}, {onConflict:'user_id,id'});
      if(error) throw error;
    } else {
      const {error} = await sb.from('docs').delete().eq('user_id', this.user.id).eq('id', id);
      if(error) throw error;
      delete this.docs[id];
    }
  },
  async pump(){
    if(this.busy) return; this.busy = true;
    while(this.queue.length){
      const id = this.queue[0];
      try{ await this.writeOne(id); }
      catch(e){
        await new Promise(r=>setTimeout(r, 800+Math.random()*800));
        try{ await this.writeOne(id); }
        catch(e2){ console.warn(e2); toast('A change didn’t save — check your connection. It will retry on your next edit.', 4500); }
      }
      this.queue.shift();
    }
    this.busy = false; setStatus();
  },
  remove(id){ if(this.mode==='cloud'){ this.docs[id] = {_deleted:true}; this.dirty.delete(id); if(!this.queue.includes(id)) this.queue.push(id); this.pump(); } else { delete this.docs[id]; this.touch(id); } }
};
function flushNow(){
  if(Store.mode==='local'){ clearTimeout(Store._lt); try{ localStorage.setItem(LS_KEY, JSON.stringify(Store.docs)); }catch(e){} return; }
  if(Store.mode==='cloud' && Store.dirty.size){ for(const id of Store.dirty){ clearTimeout(Store._t[id]); if(!Store.queue.includes(id)) Store.queue.push(id); } Store.dirty.clear(); Store.pump(); }
}
document.addEventListener('visibilitychange', ()=>{ if(document.visibilityState==='visible') Store.reload(false); else flushNow(); });
window.addEventListener('pagehide', flushNow);
function setStatus(text, kind){
  const el = $('#storeStatus'); if(!el) return;
  if(text){ el.innerHTML = `<span class="dot ${kind||''}"></span>${esc(text)}`; return; }
  if(Store.mode==='cloud') el.innerHTML = `<span class="dot ok"></span>${Store.queue.length||Store.dirty.size ? 'Saving…' : 'Synced to your account'}`;
  else if(Store.mode==='local') el.innerHTML = `<span class="dot warn"></span>Saved on this device only`;
  else if(Store.mode==='memory') el.innerHTML = `<span class="dot warn"></span>Not saving — export a backup before leaving`;
  else el.innerHTML = `<span class="dot"></span>Not signed in`;
}

// ───────────────────────── Accounts ─────────────────────────
async function boot(){
  if(!sb){ Store.useLocal(); return; }
  const {data:{session}} = await sb.auth.getSession();
  if(session) Store.startCloud(session.user);
  else if(localStorage.getItem(GUEST_KEY)==='1') Store.useLocal();
  else { S.auth = true; Store.loaded = true; render(); }
  sb.auth.onAuthStateChange((ev, sess) => {
    if(ev==='SIGNED_OUT'){ Store.reset(); S.auth=true; Store.loaded=true; render(); }
    if(ev==='SIGNED_IN' && sess && (!Store.user || Store.user.id!==sess.user.id)){ S.auth=false; localStorage.removeItem(GUEST_KEY); Store.startCloud(sess.user); }
    if(ev==='PASSWORD_RECOVERY') setTimeout(()=>newPasswordModal(), 300);
  });
}
function authView(){
  return `<div style="max-width:420px;margin:6vh auto 0">
   <div class="brand" style="font-size:22px;margin-bottom:6px"><span class="mark">B&amp;T</span>Books &amp; Taxes</div>
   <p class="sub">Personal &amp; business bookkeeping, write-offs, and tax prep in one place.</p>
   <div class="card stack">
    <label class="fld">Email<input type="text" inputmode="email" autocomplete="email" id="auEmail" placeholder="you@example.com"></label>
    <label class="fld">Password<input type="password" autocomplete="current-password" id="auPass" placeholder="At least 8 characters"></label>
    <div id="auMsg" class="small"></div>
    <div class="row"><button class="btn primary" data-act="signIn" style="flex:1">Sign in</button><button class="btn" data-act="signUp" style="flex:1">Create account</button></div>
    <button class="btn ghost sm" data-act="forgot">Forgot password?</button>
   </div>
   <p class="small muted" style="text-align:center;margin-top:16px"><a href="#" data-act="guest">Use without an account</a> — books stay on this device only and Claude features are off.</p>
  </div>`;
}
function authMsg(t, bad){ const m=$('#auMsg'); if(m){ m.textContent=t; m.style.color = bad?'var(--bad)':'var(--accent)'; } }
function authCreds(){ return {email:($('#auEmail')?.value||'').trim(), password:$('#auPass')?.value||''}; }
const AUTH_ACT = {
  signIn: async () => { const c=authCreds(); if(!c.email||!c.password) return authMsg('Enter your email and password.',1); authMsg('Signing in…'); const {error}=await sb.auth.signInWithPassword(c); if(error) authMsg(error.message,1); },
  signUp: async () => { const c=authCreds(); if(!c.email||c.password.length<8) return authMsg('Use a valid email and a password of 8+ characters.',1); authMsg('Creating your account…'); const {data,error}=await sb.auth.signUp({...c, options:{emailRedirectTo: SITE_URL||undefined}}); if(error) return authMsg(error.message,1); if(!data.session) authMsg('Check your email to confirm your account, then sign in.'); },
  forgot: async () => { const {email}=authCreds(); if(!email) return authMsg('Enter your email first.',1); const {error}=await sb.auth.resetPasswordForEmail(email,{redirectTo: SITE_URL||undefined}); authMsg(error?error.message:'Check your email for a reset link.', !!error); },
  guest: () => { localStorage.setItem(GUEST_KEY,'1'); S.auth=false; Store.useLocal(); },
  signOut: async () => { if(!await confirmBox('Sign out of Books & Taxes on this device?','Sign out')) return; await sb.auth.signOut(); },
  toAuth: () => { localStorage.removeItem(GUEST_KEY); Store.reset(); S.auth=true; Store.loaded=true; render(); },
  deleteAccount: async () => {
    if(!await confirmBox('Permanently delete your account and every transaction, mileage entry and tax return saved in it? Download a backup first if you might need it. This can’t be undone.','Delete forever',true)) return;
    try{ const r = await apiFetch('/api/delete-account', {}); if(!r.ok) throw new Error(await r.text()); await sb.auth.signOut(); toast('Your account and data were deleted.', 4000); }
    catch(e){ toast('Couldn’t delete the account: '+(e.message||e), 5000); }
  },
};
function newPasswordModal(){
  modal(`<h2>Set a new password</h2><label class="fld">New password<input type="password" id="npw" autocomplete="new-password"></label><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn primary" data-x="s">Save</button></div>`,
   (m,close)=>m.addEventListener('click', async e=>{ if(e.target.dataset.x!=='s') return; const pw=m.querySelector('#npw').value; if(pw.length<8){ toast('Use 8+ characters'); return; } const {error}=await sb.auth.updateUser({password:pw}); if(error) toast(error.message); else { close(); toast('Password updated'); } }));
}
function accountCard(){
  if(!sb) return '';
  if(Store.mode==='cloud') return `<div class="card" style="margin-top:14px"><h2>Account</h2><div class="row"><span>Signed in as <b>${esc(Store.user?.email||'')}</b></span><div class="spacer"></div><button class="btn" data-act="signOut">Sign out</button><button class="btn danger" data-act="deleteAccount">Delete account</button></div><p class="small muted">Your books are stored in your private account. Deleting your account erases all of it.</p></div>`;
  return `<div class="card" style="margin-top:14px"><h2>Account</h2><div class="row"><span class="muted">Using without an account — data stays on this device.</span><div class="spacer"></div><button class="btn primary" data-act="toAuth">Sign in or create account</button></div></div>`;
}

// ───────────────────────── Server calls (Netlify functions) ─────────────────────────
async function apiFetch(path, body){
  const {data:{session}} = await sb.auth.getSession();
  if(!session) throw new Error('Please sign in again.');
  return fetch(API_BASE + path, {method:'POST', headers:{'content-type':'application/json', Authorization:'Bearer '+session.access_token}, body:JSON.stringify(body)});
}
async function askJSON(prompt){
  if(!sb || Store.mode!=='cloud') throw {message:'Sign in to use Claude features.'};
  const r = await apiFetch('/api/claude', {prompt});
  if(r.status===429) throw {code:'rate_limited', message:'Claude is busy — try again in a minute.'};
  if(!r.ok) throw {message:(await r.text()).slice(0,200) || ('Error '+r.status)};
  const {text} = await r.json();
  const m = (text||'').match(/\[[\s\S]*\]/);
  let v; try{ v = JSON.parse(m ? m[0] : text); }catch(e){ throw {message:'Claude returned something unexpected — try again.'}; }
  if(v && !Array.isArray(v) && Array.isArray(v.items)) v = v.items;
  return Array.isArray(v) ? v : [];
}
async function download(filename, data){
  try{
    if(Capacitor.isNativePlatform()){
      await Filesystem.writeFile({path:filename, data, directory:Directory.Cache, encoding:Encoding.UTF8});
      const {uri} = await Filesystem.getUri({path:filename, directory:Directory.Cache});
      await Share.share({title:filename, url:uri, dialogTitle:'Save or send '+filename});
      return;
    }
    const type = filename.endsWith('.csv') ? 'text/csv' : filename.endsWith('.json') ? 'application/json' : 'text/plain';
    const url = URL.createObjectURL(new Blob([data], {type}));
    const a = document.createElement('a'); a.href=url; a.download=filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url), 2000);
  }catch(e){
    if(e && /cancel/i.test(e.message||'')) return;
    modal(`<h2>${esc(filename)}</h2><p class="small muted">Couldn’t save the file — copy this instead.</p><textarea style="width:100%;height:300px" class="mono">${esc(data)}</textarea><div class="row" style="justify-content:flex-end"><button class="btn primary" data-x="c">Close</button></div>`, (m,close)=>m.addEventListener('click',e=>{ if(e.target.dataset.x) close(); }));
  }
}

// ───────────────────────── Data access ─────────────────────────
const settings = () => Store.get('settings', ()=>({businesses:[], rules:[]}));
const profile = y => { const p = Store.get('profile-'+y, defaultProfile); for(const [k,v] of Object.entries(defaultProfile())) if(p[k]===undefined) p[k]=clone(v); return p; };
function allTx(){ const out=[]; for(const [id,d] of Object.entries(Store.docs)) if(id.startsWith('tx-') && d.items) for(const t of d.items) out.push(t); return out; }
function yearTx(y){ return allTx().filter(t => t.date && t.date.startsWith(String(y))); }
function allMiles(){ const out=[]; for(const [id,d] of Object.entries(Store.docs)) if(id.startsWith('mi-') && d.items) for(const m of d.items) out.push(m); return out; }
function txDocOf(id){ for(const [k,d] of Object.entries(Store.docs)) if(k.startsWith('tx-') && d.items && d.items.some(t=>t.id===id)) return k; return null; }
function saveTx(t){
  const target = 'tx-' + t.date.slice(0,7);
  const cur = txDocOf(t.id);
  if(cur && cur!==target){ const d=Store.docs[cur]; d.items = d.items.filter(x=>x.id!==t.id); Store.touch(cur); }
  const d = Store.get(target, ()=>({items:[]})); d.items = d.items || [];
  const i = d.items.findIndex(x=>x.id===t.id); if(i>=0) d.items[i]=t; else d.items.push(t);
  Store.touch(target);
}
function deleteTx(ids){ const set=new Set(ids); for(const [k,d] of Object.entries(Store.docs)) if(k.startsWith('tx-') && d.items && d.items.some(t=>set.has(t.id))){ d.items=d.items.filter(t=>!set.has(t.id)); Store.touch(k); } }
function findTx(id){ return allTx().find(t=>t.id===id); }
function saveMile(m){ const k='mi-'+m.date.slice(0,4); for(const [kk,d] of Object.entries(Store.docs)) if(kk.startsWith('mi-') && kk!==k && d.items && d.items.some(x=>x.id===m.id)){ d.items=d.items.filter(x=>x.id!==m.id); Store.touch(kk);} const d=Store.get(k,()=>({items:[]})); const i=d.items.findIndex(x=>x.id===m.id); if(i>=0) d.items[i]=m; else d.items.push(m); Store.touch(k); }
function deleteMile(id){ for(const [k,d] of Object.entries(Store.docs)) if(k.startsWith('mi-') && d.items && d.items.some(x=>x.id===id)){ d.items=d.items.filter(x=>x.id!==id); Store.touch(k);} }
function books(){ return {businesses: settings().businesses, tx: allTx(), miles: allMiles()}; }
function compute(y=S.year, opts){ return computeTax(y, profile(y), books(), opts); }
function bookName(b){ if(b==='personal') return 'Personal'; const x=settings().businesses.find(z=>z.id===b); return x?x.name:'(deleted business)'; }
function catName(t){ const c = (t.book==='personal'?PERC:BIZC)[t.cat]; return c?c.name:'Uncategorized'; }
function deductibleAmt(t){
  if(t.book==='personal'){ const c=PERC[t.cat]; return c&&c.ded&&t.dir==='out' ? n0(t.amount) : 0; }
  const c=BIZC[t.cat]; if(!c||c.nd||c.kind==='in'||t.dir!=='out') return 0;
  const p=(t.pct==null?100:n0(t.pct))/100; return n0(t.amount)*p*(t.cat==='meals'?0.5:1);
}
function catOptions(book, sel){
  if(book==='personal'){
    const groups={}; for(const c of PER_CATS) (groups[c.grp]=groups[c.grp]||[]).push(c);
    return Object.entries(groups).map(([g,cs])=>`<optgroup label="${g}">${cs.map(c=>`<option value="${c.id}"${c.id===sel?' selected':''}>${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
  }
  const inc = BIZ_CATS.filter(c=>c.kind==='in'), exp = BIZ_CATS.filter(c=>!c.kind||c.kind==='out').filter(c=>!c.nd), nd = BIZ_CATS.filter(c=>c.nd);
  const o = cs => cs.map(c=>`<option value="${c.id}"${c.id===sel?' selected':''}>${esc(c.name)}${c.line?` · L${c.line}`:''}</option>`).join('');
  return `<optgroup label="Income">${o(inc)}</optgroup><optgroup label="Write-offs (Schedule C)">${o(exp)}</optgroup><optgroup label="Other">${o(nd)}</optgroup>`;
}
function bookOptions(sel, withAll){
  const bs = settings().businesses;
  return (withAll?`<option value="all"${sel==='all'?' selected':''}>All books</option>`:'') + `<option value="personal"${sel==='personal'?' selected':''}>Personal</option>` + bs.map(b=>`<option value="${b.id}"${b.id===sel?' selected':''}>${esc(b.name)}</option>`).join('');
}
function applyRules(t){
  const rules = settings().rules||[]; const d = (t.desc||'').toLowerCase();
  for(const r of rules){ if(r.match && d.includes(r.match.toLowerCase())){ t.book = r.book; t.cat = r.cat; if(r.pct!=null) t.pct=r.pct; return true; } }
  return false;
}

// ───────────────────────── App state & nav ─────────────────────────
const NAV = [
  ['dashboard','◧','Dashboard'], ['transactions','≡','Transactions'], ['import','↥','Import'],
  ['writeoffs','✂','Write-offs'], ['taxes','§','Do my taxes'], ['estimates','◷','Quarterly taxes'], ['setup','⚙','Businesses & rules'],
];
const S = { view:'dashboard', year: YEARS.includes(new Date().getFullYear()) ? new Date().getFullYear() : 2026,
  tx:{book:'all', month:'all', cat:'all', q:'', only:'', limit:300, sel:new Set()}, taxTab:'interview', woTab:'summary', imp:null, ai:null, showTable:false, project:false };
function setView(v){ S.view = v; if(location.hash !== '#'+v) history.replaceState(null,'','#'+v); render(); window.scrollTo(0,0); }
let pendingRender = false;
function softRender(){
  const a = document.activeElement;
  if(a && $('#main').contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)){ pendingRender = true; return; }
  render();
}
document.addEventListener('focusout', ()=> setTimeout(()=>{ if(pendingRender){ const a=document.activeElement; if(!(a && $('#main').contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName))){ pendingRender=false; render(); } } }, 50));

function render(){
  if(S.auth){ $('#nav').innerHTML=''; $('#yearSel').parentElement.style.display='none'; $('#main').innerHTML=authView(); setStatus(); return; }
  $('#yearSel').parentElement.style.display='';
  $('#nav').innerHTML = NAV.map(([id,ic,l])=>`<button data-act="nav" data-v="${id}" class="${S.view===id?'on':''}"><span class="ic">${ic}</span>${l}</button>`).join('');
  $('#yearSel').innerHTML = YEARS.map(y=>`<option${y===S.year?' selected':''}>${y}</option>`).join('');
  if(!Store.loaded){ $('#main').innerHTML = `<div class="empty">Loading your books…</div>`; return; }
  const v = VIEWS[S.view] || VIEWS.dashboard;
  $('#main').innerHTML = v() + `<p class="disclaimer">Books &amp; Taxes estimates federal tax using ${S.year} IRS figures (including One Big Beautiful Bill Act changes) and prepares worksheets you copy into IRS Free File, Free File Fillable Forms, tax software, or hand to a preparer. It does not e-file. It's not tax advice — situations like rental property, multi-state income, AMT, depreciation schedules, or S-corp/partnership returns need a professional.</p>`;
  AFTER[S.view] && AFTER[S.view]();
}
const AFTER = {};

// ───────────────────────── Dashboard ─────────────────────────
function monthly(y, filterFn){
  const inc = Array(12).fill(0), exp = Array(12).fill(0);
  for(const t of yearTx(y)){ if(!filterFn(t)) continue; const m = +t.date.slice(5,7)-1; const c=(t.book==='personal'?PERC:BIZC)[t.cat]; if(!c || (c.nd && t.cat!=='uncat')) continue;
    if(c.kind==='in') inc[m] += t.dir==='in'? n0(t.amount) : -n0(t.amount);
    else if(t.dir==='out') exp[m] += n0(t.amount); else exp[m] -= n0(t.amount);
  }
  return {inc, exp};
}
function monthsElapsed(y){ const now=new Date(); if(now.getFullYear()>y) return 12; if(now.getFullYear()<y) return 0; return now.getMonth() + now.getDate()/31; }
VIEWS = {};
VIEWS.dashboard = function(){
  const y = S.year, bs = settings().businesses;
  const me = monthsElapsed(y); const canProject = me>0 && me<12;
  const T = compute(y, S.project && canProject ? {scale: 12/me} : undefined);
  const noBiz = compute(y, Object.assign({noBiz:true}, S.project && canProject ? {scale:12/me} : {}));
  const setAside = T.seNet>0 ? Math.max(0,(T.totalTax - noBiz.totalTax))/T.seNet : 0;
  const txs = yearTx(y);
  const uncat = txs.filter(t=>t.cat==='uncat').length;
  const writeoffs = txs.reduce((a,t)=>a+deductibleAmt(t),0) + T.biz.reduce((a,b)=>a+b.mileageDed+b.homeOffice,0);
  const next = nextDue(T);
  const per = monthly(y, t=>t.book==='personal');
  const perSpend = {}; for(const t of txs) if(t.book==='personal' && t.dir==='out'){ const c=PERC[t.cat]; if(c && c.grp==='Spending') perSpend[c.name]=(perSpend[c.name]||0)+n0(t.amount); }
  const topSpend = Object.entries(perSpend).sort((a,b)=>b[1]-a[1]).slice(0,6); const maxS = topSpend.length?topSpend[0][1]:1;
  const bal = T.balance;
  return `
  <div class="row"><div><h1>${y} at a glance</h1><p class="sub">${txs.length} transactions · ${bs.length} business${bs.length===1?'':'es'} · filing ${FILING[T.fs].toLowerCase()}</p></div><div class="spacer"></div>
   ${canProject?`<label class="chk"><input type="checkbox" data-act="project" ${S.project?'checked':''}> Project full year from year-to-date</label>`:''}
   <button class="btn primary" data-act="addTx">+ Add transaction</button></div>
  ${!bs.length?`<div class="banner i"><div><b>Start here:</b> add your business (sole proprietor or single-member LLC) so its income and write-offs flow into Schedule C. <a href="#setup" data-act="nav" data-v="setup">Add a business →</a></div></div>`:''}
  ${uncat?`<div class="banner w"><div>${uncat} transaction${uncat===1?' is':'s are'} uncategorized — they don't count toward taxes yet. <a href="#transactions" data-act="reviewUncat">Review them →</a></div></div>`:''}
  ${S.project&&canProject?`<div class="banner i">Projection: business income, expenses, and miles scaled by ${(12/me).toFixed(2)}× to estimate the full year.</div>`:''}
  <div class="grid g4">
    <div class="card tile"><div class="lbl">Business net profit</div><div class="val num ${T.seNet<0?'neg':''}">${fmt(T.seNet)}</div><div class="note">Schedule C, all businesses</div></div>
    <div class="card tile"><div class="lbl">Write-offs tracked</div><div class="val num">${fmt(writeoffs)}</div><div class="note">business + personal deductions</div></div>
    <div class="card tile"><div class="lbl">Est. federal tax</div><div class="val num">${fmt(T.totalTax)}</div><div class="note">${pctf(T.effective)} effective · ${Math.round(T.marginal*100)}% bracket</div></div>
    <div class="card tile"><div class="lbl">${bal>=0?'Est. refund':'Est. amount owed'}</div><div class="val num ${bal>=0?'pos':'neg'}">${fmt(Math.abs(bal))}</div><div class="note">after withholding & payments</div></div>
  </div>
  <div class="grid g3" style="margin-top:14px">
    <div class="card" style="grid-column:span 2"><div class="row"><h2 style="margin:0">Business income vs. expenses by month</h2><div class="spacer"></div><button class="btn sm ghost" data-act="toggleTable">${S.showTable?'Show chart':'Show table'}</button></div>
      <div id="bizChart" style="margin-top:10px"></div></div>
    <div class="stack">
      <div class="card"><h3>Set aside for taxes</h3><div class="result-big num">${pctf(setAside)}</div><div class="small muted">of each dollar of business profit (federal income + self-employment tax${T.P.stateRate?' — add '+(n0(T.P.stateRate)+n0(T.P.localRate))+'% for state/local':''}).</div></div>
      <div class="card"><h3>Next quarterly payment</h3>${next?`<div class="result-big num">${fmt(next.amt)}</div><div class="small muted">due ${next.label}${next.amt<=0?' — you look covered':''}</div>`:`<div class="small muted">No more ${y} due dates.</div>`}<div style="margin-top:8px"><a href="#estimates" data-act="nav" data-v="estimates">Plan payments →</a></div></div>
    </div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h2>Businesses</h2>${T.biz.length? `<table><tr><th>Business</th><th class="r">Revenue</th><th class="r">Write-offs</th><th class="r">Net</th></tr>${T.biz.map(b=>`<tr><td>${esc(b.name)}</td><td class="r num">${fmt(b.l7)}</td><td class="r num">${fmt(b.l28+b.cogs+b.homeOffice)}</td><td class="r num ${b.l31<0?'neg':''}">${fmt(b.l31)}</td></tr>`).join('')}</table>` : '<p class="muted">No businesses yet.</p>'}</div>
    <div class="card"><h2>Personal spending</h2>
      <div class="row small" style="margin-bottom:8px"><span>In: <b class="num">${fmt(per.inc.reduce((a,b)=>a+b,0))}</b></span><span>Out: <b class="num">${fmt(Object.values(perSpend).reduce((a,b)=>a+b,0))}</b></span></div>
      ${topSpend.length? topSpend.map(([k,v])=>`<div class="hbar"><span>${esc(k)}</span><div class="track"><div class="fill" style="width:${(v/maxS*100).toFixed(1)}%"></div></div><span class="num" style="text-align:right">${fmt(v)}</span></div>`).join('') : '<p class="muted">Categorize personal spending to see where your money goes.</p>'}
    </div>
  </div>
  ${T.warn.length?`<div class="card" style="margin-top:14px"><h2>Heads-up</h2>${T.warn.map(w=>`<div class="banner w" style="margin-bottom:8px">${esc(w)}</div>`).join('')}</div>`:''}`;
};
AFTER.dashboard = function(){
  const {inc, exp} = monthly(S.year, t=>t.book!=='personal');
  const el = $('#bizChart'); if(!el) return;
  if(S.showTable){ el.innerHTML = `<table><tr><th>Month</th><th class="r">Income</th><th class="r">Expenses</th><th class="r">Net</th></tr>${MONTHS.map((m,i)=>`<tr><td>${m}</td><td class="r num">${fmt(inc[i])}</td><td class="r num">${fmt(exp[i])}</td><td class="r num">${fmt(inc[i]-exp[i])}</td></tr>`).join('')}</table>`; return; }
  const W=720,H=230,pl=52,pr=8,pt=10,pb=26; const max = Math.max(1, ...inc, ...exp); const nice = niceMax(max);
  const cw = (W-pl-pr)/12, bw = Math.min(14, cw/3.2);
  const yv = v => pt + (H-pt-pb)*(1 - Math.max(0,v)/nice);
  let g = ''; for(let i=0;i<=4;i++){ const v=nice*i/4, yy=yv(v); g += `<line x1="${pl}" x2="${W-pr}" y1="${yy}" y2="${yy}" stroke="var(--line-2)"/><text x="${pl-6}" y="${yy+4}" text-anchor="end" font-size="10.5" fill="var(--ink-3)" font-family="IBM Plex Mono">${shortMoney(v)}</text>`; }
  const bar = (x,v,col) => { if(v<=0) return ''; const y0=yv(0), y1=yv(v), h=Math.max(1,y0-y1), r=Math.min(4,h,bw/2); return `<path d="M${x},${y0} V${y1+r} Q${x},${y1} ${x+r},${y1} H${x+bw-r} Q${x+bw},${y1} ${x+bw},${y1+r} V${y0} Z" fill="${col}"/>`; };
  let bars='', hits='';
  MONTHS.forEach((m,i)=>{ const cx = pl + cw*i + cw/2; bars += bar(cx-bw-1, inc[i], 'var(--s1)') + bar(cx+1, exp[i], 'var(--s2)') + `<text x="${cx}" y="${H-8}" text-anchor="middle" font-size="11" fill="var(--ink-3)">${m}</text>`;
    hits += `<rect x="${pl+cw*i}" y="${pt}" width="${cw}" height="${H-pt-pb}" fill="transparent" data-m="${i}"/>`; });
  el.innerHTML = `<div class="legend"><span><i style="background:var(--s1)"></i>Income</span><span><i style="background:var(--s2)"></i>Expenses</span></div><div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly business income and expenses">${g}<line x1="${pl}" x2="${W-pr}" y1="${yv(0)}" y2="${yv(0)}" stroke="var(--line)"/>${bars}${hits}</svg></div>`;
  const tip = $('#tip');
  el.querySelectorAll('rect[data-m]').forEach(r => {
    r.addEventListener('mousemove', e => { const i=+r.dataset.m; tip.innerHTML = `<b>${MONTHS[i]} ${S.year}</b><div class="kv" style="gap:16px"><span>Income</span><span>${fmtc(inc[i])}</span></div><div class="kv" style="gap:16px"><span>Expenses</span><span>${fmtc(exp[i])}</span></div><div class="kv" style="gap:16px;border:0"><span>Net</span><span>${fmtc(inc[i]-exp[i])}</span></div>`; tip.style.display='block'; tip.style.left=(e.clientX+14)+'px'; tip.style.top=(e.clientY+window.scrollY-10)+'px'; tip.style.position='absolute'; });
    r.addEventListener('mouseleave', ()=> tip.style.display='none');
  });
};
function niceMax(v){ const p = Math.pow(10, Math.floor(Math.log10(v))); for(const m of [1,2,2.5,5,10]) if(m*p >= v) return m*p; return 10*p; }
function shortMoney(v){ return v>=1e6 ? '$'+(v/1e6).toFixed(1)+'M' : v>=1000 ? '$'+(v/1000).toFixed(v>=10000?0:1)+'k' : '$'+Math.round(v); }
function nextDue(T){
  const td = today(); const per = T.needFromEst/4;
  for(let i=0;i<4;i++){ if(T.R.due[i] >= td){ const owedSoFar = per*(i+1) - T.estQ.slice(0,i+1).reduce((a,b)=>a+b,0); const d=new Date(T.R.due[i]+'T12:00:00'); return {i, amt:Math.max(0, owedSoFar), label:d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}; } }
  return null;
}

// ───────────────────────── Transactions ─────────────────────────
VIEWS.transactions = function(){
  const f = S.tx; const y=S.year;
  let list = yearTx(y);
  if(f.book!=='all') list = list.filter(t=>t.book===f.book);
  if(f.month!=='all') list = list.filter(t=>t.date.slice(5,7)===f.month);
  if(f.cat!=='all') list = list.filter(t=>t.cat===f.cat);
  if(f.only==='uncat') list = list.filter(t=>t.cat==='uncat');
  if(f.only==='ded') list = list.filter(t=>deductibleAmt(t)>0);
  if(f.q){ const q=f.q.toLowerCase(); list = list.filter(t=>(t.desc||'').toLowerCase().includes(q) || (t.note||'').toLowerCase().includes(q) || String(t.amount).includes(q)); }
  list.sort((a,b)=> b.date.localeCompare(a.date) || (a.desc||'').localeCompare(b.desc||''));
  const totIn = list.filter(t=>t.dir==='in').reduce((a,t)=>a+n0(t.amount),0), totOut = list.filter(t=>t.dir==='out').reduce((a,t)=>a+n0(t.amount),0);
  const totDed = list.reduce((a,t)=>a+deductibleAmt(t),0);
  const shown = list.slice(0, f.limit);
  const cats = f.book==='personal' ? PER_CATS : f.book==='all' ? [...BIZ_CATS, ...PER_CATS.filter(c=>!BIZC[c.id])] : BIZ_CATS;
  const allSel = shown.length && shown.every(t=>f.sel.has(t.id));
  return `
  <div class="row"><div><h1>Transactions</h1><p class="sub">Your ${y} books — personal and business. Pick a book and category for each line; write-offs flow into your return automatically.</p></div><div class="spacer"></div>
    <button class="btn" data-act="aiCat" ${list.some(t=>t.cat==='uncat')?'':'disabled'}>✦ Auto-categorize with Claude</button><button class="btn primary" data-act="addTx">+ Add</button></div>
  <div class="card">
    <div class="row" style="margin-bottom:12px">
      <input type="search" placeholder="Search description, note, amount" value="${esc(f.q)}" data-txf="q" style="flex:1;min-width:200px">
      <select data-txf="book">${bookOptions(f.book,true)}</select>
      <select data-txf="month"><option value="all">All months</option>${MONTHS.map((m,i)=>{const v=String(i+1).padStart(2,'0');return `<option value="${v}"${f.month===v?' selected':''}>${m}</option>`}).join('')}</select>
      <select data-txf="cat"><option value="all">All categories</option>${cats.map(c=>`<option value="${c.id}"${f.cat===c.id?' selected':''}>${esc(c.name)}</option>`).join('')}</select>
      <select data-txf="only"><option value="">Everything</option><option value="uncat"${f.only==='uncat'?' selected':''}>Uncategorized only</option><option value="ded"${f.only==='ded'?' selected':''}>Write-offs only</option></select>
    </div>
    <div class="row small muted" style="margin-bottom:6px"><span>${list.length} shown</span><span>In <b class="num">${fmtc(totIn)}</b></span><span>Out <b class="num">${fmtc(totOut)}</b></span><span>Deductible <b class="num pos">${fmtc(totDed)}</b></span></div>
    ${list.length ? `<div style="overflow-x:auto"><table class="tx">
      <tr><th style="width:28px"><input type="checkbox" data-act="selAll" ${allSel?'checked':''}></th><th>Date</th><th>Description</th><th>Book</th><th>Category</th><th class="r">Amount</th><th class="r" title="Business-use percentage">Bus. %</th><th class="r">Deductible</th><th></th></tr>
      ${shown.map(t=>`<tr data-id="${t.id}">
        <td><input type="checkbox" data-act="sel" ${f.sel.has(t.id)?'checked':''}></td>
        <td class="num small">${t.date.slice(5)}</td>
        <td class="desc" title="${esc(t.desc)}${t.note?' — '+esc(t.note):''}">${esc(t.desc)}${t.note?` <span class="muted small">· ${esc(t.note)}</span>`:''}</td>
        <td><select data-txe="book">${bookOptions(t.book)}</select></td>
        <td><select data-txe="cat" ${t.cat==='uncat'?'style="border-color:var(--warn)"':''}>${catOptions(t.book, t.cat)}</select></td>
        <td class="r num ${t.dir==='in'?'pos':''}">${t.dir==='in'?'+':'−'}${fmtc(n0(t.amount)).replace('$','$')}</td>
        <td class="r">${t.book!=='personal' && t.dir==='out' ? `<input type="number" min="0" max="100" value="${t.pct==null?100:t.pct}" data-txe="pct">` : ''}</td>
        <td class="r num">${deductibleAmt(t)?fmtc(deductibleAmt(t)):'<span class="muted">—</span>'}</td>
        <td class="r"><button class="btn sm ghost" data-act="editTx">Edit</button></td></tr>`).join('')}
    </table></div>
    ${list.length>shown.length?`<div class="row" style="justify-content:center;margin-top:10px"><button class="btn" data-act="more">Show more (${list.length-shown.length} left)</button></div>`:''}`
    : `<div class="empty">No transactions here yet.<br><br><button class="btn primary" data-act="addTx">Add one</button> <button class="btn" data-act="nav" data-v="import">Import a bank CSV</button></div>`}
  </div>
  ${f.sel.size?`<div class="bulkbar"><b>${f.sel.size} selected</b><select id="bulkBook">${bookOptions('')}</select><select id="bulkCat"></select><button class="btn sm" data-act="bulkApply">Apply</button><button class="btn sm" data-act="bulkRule">Make a rule</button><div class="spacer"></div><button class="btn sm danger" data-act="bulkDel">Delete</button><button class="btn sm ghost" style="color:inherit" data-act="selNone">Clear</button></div>`:''}`;
};
AFTER.transactions = function(){
  const bb = $('#bulkBook'), bc = $('#bulkCat');
  if(bb){ bb.value = 'personal'; const upd=()=>bc.innerHTML = catOptions(bb.value,'uncat'); bb.addEventListener('change', upd); upd(); }
};
function txForm(t){
  const isNew = !t; t = t || {id:uid(), date: S.year===new Date().getFullYear()? today() : S.year+'-01-01', desc:'', amount:'', dir:'out', book: settings().businesses[0]?.id || 'personal', cat:'uncat', pct:100, note:''};
  modal(`<h2>${isNew?'Add':'Edit'} transaction</h2>
    <div class="fields" style="grid-template-columns:1fr 1fr">
      <label class="fld">Date<input type="date" name="date" value="${t.date}"></label>
      <label class="fld">Money<select name="dir"><option value="out"${t.dir==='out'?' selected':''}>Out (expense / payment)</option><option value="in"${t.dir==='in'?' selected':''}>In (income / refund)</option></select></label>
      <label class="fld" style="grid-column:span 2">Description<input type="text" name="desc" value="${esc(t.desc)}" placeholder="e.g. Adobe subscription, Client payment"></label>
      <label class="fld">Amount<input type="number" step="0.01" min="0" name="amount" value="${t.amount}"></label>
      <label class="fld">Book<select name="book">${bookOptions(t.book)}</select></label>
      <label class="fld" style="grid-column:span 2">Category<select name="cat">${catOptions(t.book,t.cat)}</select></label>
      <label class="fld">Business use %<input type="number" name="pct" min="0" max="100" value="${t.pct==null?100:t.pct}"><small>e.g. phone used 60% for work</small></label>
      <label class="fld">Note / receipt ref<input type="text" name="note" value="${esc(t.note||'')}" placeholder="who, why, receipt #"></label>
    </div>
    <p class="small muted">Keep receipts for write-offs. For meals, note who you met and the business purpose.</p>
    <div class="row" style="justify-content:flex-end">${isNew?'':'<button class="btn danger" data-x="del">Delete</button><div class="spacer"></div>'}<button class="btn" data-x="cancel">Cancel</button><button class="btn primary" data-x="save">Save</button></div>`,
  (m, close) => {
    const fld = n => m.querySelector(`[name=${n}]`);
    fld('book').addEventListener('change', ()=> fld('cat').innerHTML = catOptions(fld('book').value,'uncat'));
    fld('desc').focus();
    m.addEventListener('click', async e => {
      const x = e.target.dataset.x; if(!x) return;
      if(x==='cancel') return close();
      if(x==='del'){ close(); deleteTx([t.id]); render(); toast('Deleted'); return; }
      const nt = {...t, date:fld('date').value, dir:fld('dir').value, desc:fld('desc').value.trim(), amount:Math.abs(n0(fld('amount').value)), book:fld('book').value, cat:fld('cat').value, pct:Math.max(0,Math.min(100,n0(fld('pct').value))), note:fld('note').value.trim(), src:t.src||'manual'};
      if(!nt.date || !nt.amount){ toast('Add a date and amount.'); return; }
      if(nt.cat==='uncat' && isNew && applyRules(nt)) toast('Categorized by your rule');
      saveTx(nt); close(); render(); if(!nt.date.startsWith(String(S.year))) toast(`Saved to ${nt.date.slice(0,4)} — switch years to see it.`);
    });
  });
}

// ───────────────────────── Import ─────────────────────────
function parseCSV(text){
  const rows=[]; let row=[], cell='', q=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(q){ if(ch==='"'){ if(text[i+1]==='"'){cell+='"';i++;} else q=false; } else cell+=ch; }
    else if(ch==='"') q=true; else if(ch===','){ row.push(cell); cell=''; }
    else if(ch==='\n'||ch==='\r'){ if(ch==='\r'&&text[i+1]==='\n') i++; row.push(cell); cell=''; if(row.some(c=>c.trim()!=='')) rows.push(row); row=[]; }
    else cell+=ch;
  }
  row.push(cell); if(row.some(c=>c.trim()!=='')) rows.push(row);
  return rows;
}
function parseDate(s){
  s=(s||'').trim(); let m;
  if(m=s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)) return `${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}`;
  if(m=s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/)){ let y=m[3]; if(y.length===2) y='20'+y; return `${y}-${m[1].padStart(2,'0')}-${m[2].padStart(2,'0')}`; }
  const d = new Date(s); return isNaN(d) ? null : d.toISOString().slice(0,10);
}
function parseAmt(s){ s=String(s||'').trim(); if(!s) return null; const neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /-$/.test(s); const v = parseFloat(s.replace(/[^0-9.]/g,'')); if(isNaN(v)) return null; return neg ? -v : v; }
VIEWS.import = function(){
  const I = S.imp;
  if(!I) return `<h1>Import transactions</h1><p class="sub">Download a CSV from your bank or card (usually under Statements → Download → CSV) and drop it here. Your rules auto-categorize matching lines, and duplicates are skipped.</p>
    <div class="card"><label class="empty" style="display:block;border:2px dashed var(--line);border-radius:10px;cursor:pointer" id="drop">
      <b>Choose a CSV file</b> or drop it here<br><span class="small muted">Chase, Bank of America, Capital One, Amex, PayPal, Stripe, Square — most exports work</span>
      <input type="file" accept=".csv,text/csv" id="csvFile" style="display:none"></label>
      <details style="margin-top:12px"><summary class="small">Or paste CSV text</summary><textarea id="csvPaste" rows="6" style="width:100%;margin-top:8px" placeholder="Date,Description,Amount&#10;01/05/2026,STRIPE PAYOUT,1250.00"></textarea><button class="btn" data-act="csvPaste" style="margin-top:6px">Read pasted text</button></details>
    </div>`;
  const hdr = I.rows[0]; const opts = sel => `<option value="-1">—</option>` + hdr.map((h,i)=>`<option value="${i}"${i===sel?' selected':''}>${esc(h||'Column '+(i+1))}</option>`).join('');
  const prev = buildImport(true);
  return `<h1>Import transactions</h1><p class="sub">${esc(I.name)} · ${I.rows.length-1} rows. Match the columns, pick the book, then import.</p>
   <div class="card"><div class="fields">
     <label class="fld">Date column<select data-imp="date">${opts(I.map.date)}</select></label>
     <label class="fld">Description column<select data-imp="desc">${opts(I.map.desc)}</select></label>
     <label class="fld">Amount column<select data-imp="amt">${opts(I.map.amt)}</select><small>Or use separate debit/credit</small></label>
     <label class="fld">Debit (money out)<select data-imp="debit">${opts(I.map.debit)}</select></label>
     <label class="fld">Credit (money in)<select data-imp="credit">${opts(I.map.credit)}</select></label>
     <label class="fld">Negative amounts are<select data-imp="negOut"><option value="1"${I.negOut?' selected':''}>Money out (most banks)</option><option value="0"${!I.negOut?' selected':''}>Money in (some credit cards)</option></select></label>
     <label class="fld">Put into book<select data-imp="book">${bookOptions(I.book)}</select><small>Rules can override per line</small></label>
   </div></div>
   <div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">Preview</h2><span class="pill">${prev.items.length} new</span>${prev.dupes?`<span class="pill w">${prev.dupes} duplicates skipped</span>`:''}${prev.ruled?`<span class="pill g">${prev.ruled} matched rules</span>`:''}${prev.bad?`<span class="pill b">${prev.bad} unreadable</span>`:''}<div class="spacer"></div><button class="btn" data-act="impCancel">Cancel</button><button class="btn primary" data-act="impGo" ${prev.items.length?'':'disabled'}>Import ${prev.items.length}</button></div>
   <table style="margin-top:10px"><tr><th>Date</th><th>Description</th><th>Book</th><th>Category</th><th class="r">Amount</th></tr>
   ${prev.items.slice(0,12).map(t=>`<tr><td class="num small">${t.date}</td><td class="desc">${esc(t.desc)}</td><td>${esc(bookName(t.book))}</td><td class="small">${esc(catName(t))}</td><td class="r num ${t.dir==='in'?'pos':''}">${t.dir==='in'?'+':'−'}${fmtc(t.amount)}</td></tr>`).join('')}</table>
   ${prev.items.length>12?`<p class="small muted">…and ${prev.items.length-12} more</p>`:''}</div>`;
};
AFTER.import = function(){
  const f = $('#csvFile'); if(f){ f.addEventListener('change', ()=> f.files[0] && loadCSVFile(f.files[0])); const d=$('#drop'); d.addEventListener('dragover', e=>{e.preventDefault(); d.style.borderColor='var(--accent)';}); d.addEventListener('dragleave', ()=> d.style.borderColor=''); d.addEventListener('drop', e=>{ e.preventDefault(); const file=e.dataTransfer.files[0]; file && loadCSVFile(file); }); }
};
function loadCSVFile(file){ const r=new FileReader(); r.onload=()=>startImport(String(r.result), file.name); r.readAsText(file); }
function startImport(text, name){
  const rows = parseCSV(text.replace(/^﻿/,'')); if(rows.length<2){ toast('That file has no rows I can read.'); return; }
  // Some banks put preamble lines before the header: find first row with a date-like header
  let hi = rows.findIndex(r => r.some(c=>/date/i.test(c))); if(hi<0) hi=0; const rr = rows.slice(hi);
  const h = rr[0].map(x=>x.toLowerCase());
  const find = (...keys) => h.findIndex(x => keys.some(k => x.includes(k)));
  const map = { date: find('posting date','transaction date','date'), desc: find('description','merchant','payee','name','memo','details'), amt: find('amount','net'), debit: find('debit','withdrawal'), credit: find('credit','deposit') };
  if(map.amt>=0 && (map.amt===map.debit || map.amt===map.credit)) map.amt=-1;
  S.imp = {name, rows:rr, map, negOut:true, book: settings().businesses[0]?.id || 'personal'};
  render();
}
function buildImport(){
  const I=S.imp, m=I.map; const existing = new Set(allTx().map(t=>t.date+'|'+n0(t.amount).toFixed(2)+'|'+(t.desc||'').toLowerCase().trim()));
  const items=[]; let dupes=0, bad=0, ruled=0;
  for(const r of I.rows.slice(1)){
    const date = parseDate(r[m.date]); let amt=null;
    if(m.amt>=0) amt = parseAmt(r[m.amt]);
    if((amt===null||amt===0) && (m.debit>=0||m.credit>=0)){ const d=parseAmt(r[m.debit]), c=parseAmt(r[m.credit]); if(d) amt = -Math.abs(d); else if(c) amt = Math.abs(c); }
    if(!date || amt===null || amt===0){ bad++; continue; }
    const out = I.negOut ? amt<0 : amt>0;
    const t = {id:uid(), date, desc:(r[m.desc]||'').trim().replace(/\s+/g,' '), amount:Math.abs(amt), dir: out?'out':'in', book:I.book, cat:'uncat', pct:100, note:'', src:'import'};
    const key = t.date+'|'+t.amount.toFixed(2)+'|'+t.desc.toLowerCase();
    if(existing.has(key)){ dupes++; continue; } existing.add(key);
    if(applyRules(t)) ruled++;
    items.push(t);
  }
  return {items, dupes, bad, ruled};
}

// ───────────────────────── Write-offs ─────────────────────────
const FINDER = [
  ['Home office','Use a room regularly and only for work? Deduct $5 per sq ft, up to 300 sq ft ($1,500).','setup',null],
  ['Business mileage','Every drive to clients, suppliers, the post office or bank for the business. Log date, miles and purpose.','miles',null],
  ['Phone & internet','Deduct the business-use share — set Business % on each bill.','add','phone'],
  ['Software, AI tools & hosting','Subscriptions, domains, hosting, app store developer fees, design tools.','add','software'],
  ['Computers & equipment','Laptops, cameras, monitors, furniture — usually fully deductible in year one (Section 179 / de minimis).','add','equipment'],
  ['Inventory & cost of goods','Products you buy to resell, plus packaging and inbound shipping.','add','cogs'],
  ['Payment & bank fees','Stripe, Square, PayPal, Shopify fees and business bank charges.','add','bank_fees'],
  ['Advertising','Social ads, flyers, business cards, sponsorships, website promos.','add','advertising'],
  ['Shipping & postage','Customer shipping, labels, boxes.','add','shipping'],
  ['Professional fees','CPA, attorney, LLC filing and annual report fees, bookkeeping.','add','legal'],
  ['Business meals','50% of meals with clients, partners, or while traveling for business. Note who and why.','add','meals'],
  ['Courses & training','Classes, books, and conferences that improve skills for your current business.','add','education'],
  ['Business travel','Airfare, hotels, rideshare for trips that are mainly for business.','add','travel'],
  ['Contract labor','Freelancers and contractors you pay (send a 1099-NEC if $600+ in 2025; $2,000+ starting 2026).','add','contract'],
  ['Self-employed health insurance','Premiums you pay for yourself and family when you have business profit.','addP','se_health'],
  ['Retirement contributions','SEP-IRA or Solo 401(k) contributions cut income tax now.','addP','sep'],
  ['Charitable giving','Sadaqah and zakat given to a 501(c)(3) (like a registered masjid). From 2026, non-itemizers can deduct up to $1,000 ($2,000 joint) in cash gifts.','addP','charity'],
  ['Tips, overtime & car loan interest','New 2025–2028 deductions: qualified tips (up to $25k), overtime premium (up to $12.5k/$25k), new-car loan interest (up to $10k).','taxes',null],
  ['Half of self-employment tax','Automatic — the app deducts it for you.',null,null],
  ['20% QBI deduction','Automatic — 20% of qualified business income for sole proprietors and LLCs.',null,null],
];
VIEWS.writeoffs = function(){
  const T = compute(); const tab=S.woTab;
  const tabs = [['summary','By tax line'],['miles','Mileage log'],['finder','Write-off finder'],['scan','✦ Find missed write-offs']];
  let body='';
  if(tab==='summary'){
    body = T.biz.length ? T.biz.map(b=>`<div class="card" style="margin-bottom:14px"><div class="row"><h2 style="margin:0">${esc(b.name)}</h2><div class="spacer"></div><span class="pill g">Total write-offs ${fmt(b.l28+b.cogs+b.homeOffice)}</span></div>
      <div style="margin-top:10px">${b.cogs?line('4','Cost of goods sold',b.cogs):''}${BIZ_EXP_LINES.map(([ln,l])=> b.lines[ln] ? line(ln,l + (ln==='9'&&b.standard&&b.miles?` · ${Math.round(b.miles).toLocaleString()} mi × $${T.R.mileage}`:''), b.lines[ln]) : '').join('')}
      ${b.homeOffice?line('30',`Home office (simplified, ${b.sqft} sq ft)`,b.homeOffice):''}
      ${!b.l28&&!b.cogs?'<p class="muted">No write-offs categorized yet for this business.</p>':''}</div></div>`).join('') : `<div class="card empty">Add a business under <a href="#setup" data-act="nav" data-v="setup">Businesses &amp; rules</a> to track Schedule C write-offs.</div>`;
    body += `<div class="card"><h2>Personal deductions</h2>
      ${line('','Medical (only the part above 7.5% of AGI counts)',T.medicalIn)}${line('','State & local taxes (capped at '+fmt(T.saltCap)+')',T.saltRaw)}${line('','Mortgage interest',T.mortgage)}${line('','Charitable – cash',T.charityCash)}${line('','Charitable – goods',T.charityNon)}
      <div class="form-line total"><span class="ln"></span><span>Itemized total vs. standard deduction</span><span class="amt">${fmt(T.itemized)} vs ${fmt(T.standardDed)}</span></div>
      <p class="small" style="margin-bottom:0">${T.itemize?'<span class="pill g">Itemizing saves you more</span>':'<span class="pill">Standard deduction is bigger</span> — you get it automatically.'} ${T.nonItemCharity?`Plus ${fmt(T.nonItemCharity)} for cash charity (new 2026 non-itemizer deduction).`:''}</p>
      <div style="margin-top:10px">${line('','HSA',T.hsa)}${line('','Traditional IRA',T.ira)}${line('','Student loan interest',T.studentLoan)}${line('','SE health insurance',T.seHealth)}${line('','SEP / Solo 401(k)',T.sep)}${line('','Half of self-employment tax',T.halfSE)}${line('','QBI deduction (20%)',T.qbi)}</div></div>`;
  }
  if(tab==='miles'){
    const ms = allMiles().filter(m=>m.date.startsWith(String(S.year))).sort((a,b)=>b.date.localeCompare(a.date)); const tot = ms.reduce((a,m)=>a+n0(m.miles),0);
    const bs=settings().businesses;
    body = `<div class="card"><div class="row"><h2 style="margin:0">Mileage log · ${S.year}</h2><div class="spacer"></div><span class="pill g">${Math.round(tot).toLocaleString()} mi × $${T.R.mileage} = ${fmt(tot*T.R.mileage)}</span></div>
     ${bs.length?`<div class="row" style="margin:12px 0"><input type="date" id="miDate" value="${S.year===new Date().getFullYear()?today():S.year+'-01-01'}"><select id="miBiz">${bs.map(b=>`<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select><input type="text" id="miPurpose" placeholder="Purpose (e.g. supplier pickup)" style="flex:1;min-width:160px"><input type="text" id="miRoute" placeholder="From → To" style="width:160px"><input type="number" id="miMiles" placeholder="Miles" step="0.1" style="width:90px"><label class="chk small"><input type="checkbox" id="miRound"> Round trip</label><button class="btn primary" data-act="addMile">Log trip</button></div>`:'<p class="muted">Add a business first.</p>'}
     ${ms.length?`<table><tr><th>Date</th><th>Business</th><th>Purpose</th><th>Route</th><th class="r">Miles</th><th class="r">Deduction</th><th></th></tr>${ms.map(m=>`<tr><td class="num small">${m.date}</td><td>${esc(bookName(m.biz))}</td><td>${esc(m.purpose)}</td><td class="small muted">${esc(m.route||'')}</td><td class="r num">${n0(m.miles).toFixed(1)}</td><td class="r num">${fmtc(n0(m.miles)*T.R.mileage)}</td><td class="r"><button class="btn sm ghost danger" data-act="delMile" data-id="${m.id}">✕</button></td></tr>`).join('')}</table>`:'<p class="muted">No trips logged yet. Commuting from home to a regular workplace doesn’t count; trips to clients, suppliers, and errands for the business do.</p>'}
     <p class="small muted">The IRS wants a log made at or near the time of the trip. Standard mileage covers gas, repairs, insurance and depreciation — parking and tolls are still deductible separately.</p></div>`;
  }
  if(tab==='finder'){
    body = `<p class="small muted" style="margin-top:0">Commonly missed deductions for self-employed people and small shops. Tap one to record an expense in the right place.</p><div class="finder">${FINDER.map(([t,d,act,cat])=>`<div class="card"><b>${t}</b><p>${d}</p><div style="margin-top:auto">${act==='add'?`<button class="btn sm" data-act="finderAdd" data-cat="${cat}">+ Add expense</button>`:act==='addP'?`<button class="btn sm" data-act="finderAddP" data-cat="${cat}">+ Add</button>`:act==='miles'?`<button class="btn sm" data-act="woTab" data-t="miles">Open mileage log</button>`:act==='setup'?`<button class="btn sm" data-act="nav" data-v="setup">Set square footage</button>`:act==='taxes'?`<button class="btn sm" data-act="nav" data-v="taxes">Enter on tax return</button>`:'<span class="pill g">Automatic</span>'}</div></div>`).join('')}</div>`;
  }
  if(tab==='scan'){
    const A = S.ai;
    body = `<div class="card"><h2>Find missed write-offs</h2><p class="small muted" style="margin-top:0">Claude reviews your personal-book and uncategorized ${S.year} transactions and flags ones that look like business expenses or tax deductions. Nothing changes until you apply a suggestion.</p>
     <button class="btn primary" data-act="aiScan" ${A&&A.busy?'disabled':''}>${A&&A.busy?'Scanning…':'Scan my transactions'}</button>
     ${A&&A.err?`<div class="banner b" style="margin-top:12px">${esc(A.err)}</div>`:''}
     ${A&&A.sugg? (A.sugg.length? `<table style="margin-top:12px"><tr><th>Transaction</th><th>Suggestion</th><th>Why</th><th></th></tr>${A.sugg.map((s,i)=>{const t=findTx(s.id); if(!t) return ''; return `<tr><td><div class="desc">${esc(t.desc)}</div><div class="small muted num">${t.date} · ${fmtc(t.amount)}</div></td><td class="small">${esc(bookName(s.book))} → ${esc((s.book==='personal'?PERC:BIZC)[s.cat]?.name||s.cat)}</td><td class="small muted">${esc(s.reason||'')}</td><td class="r">${s.applied?'<span class="pill g">Applied</span>':`<button class="btn sm" data-act="aiApply" data-i="${i}">Apply</button>`}</td></tr>`}).join('')}</table><div class="row" style="justify-content:flex-end;margin-top:10px"><button class="btn" data-act="aiApplyAll">Apply all</button></div>` : '<p class="muted" style="margin-top:12px">Nothing obvious found — your books look clean.</p>') : ''}
     </div>`;
  }
  return `<h1>Write-offs</h1><p class="sub">Everything that lowers your ${S.year} tax bill, organized the way the IRS forms want it.</p>
   <div class="tabs">${tabs.map(([k,l])=>`<button class="${tab===k?'on':''}" data-act="woTab" data-t="${k}">${l}</button>`).join('')}</div>${body}`;
};
function line(ln, label, amt){ return `<div class="form-line"><span class="ln">${ln?('L'+ln):''}</span><span>${label}</span><span class="amt">${fmt(amt)}</span></div>`; }

// ───────────────────────── Claude (sample) ─────────────────────────
function validSugg(s){ if(!s||!s.id||!s.book||!s.cat) return false; if(s.book==='personal') return !!PERC[s.cat]; return settings().businesses.some(b=>b.id===s.book) && !!BIZC[s.cat]; }
async function aiCategorize(){
  const list = yearTx(S.year).filter(t=>t.cat==='uncat');
  if(!list.length) return;
  const close = modal(`<h2>Auto-categorizing…</h2><p class="muted" id="aiProg">Sending ${list.length} transactions to Claude in batches.</p>`);
  let done=0, applied=0;
  try{
    for(let i=0;i<list.length;i+=60){
      const batch = list.slice(i,i+60);
      const prompt = `You are a careful US small-business bookkeeper. Categorize each bank transaction for tax bookkeeping.
${catalogText()}
Rules: keep the transaction's current book unless it is clearly wrong (only move personal→business if the merchant obviously serves the business). Payments to the IRS/US Treasury → personal est_fed. Transfers between own accounts, credit-card payments → "transfer". If unsure, use "uncat".
Return ONLY a JSON array: [{"id":"...","book":"...","cat":"..."}].
Transactions:
${JSON.stringify(batch.map(t=>({id:t.id, date:t.date, desc:t.desc, amount:t.amount, dir:t.dir, book:t.book})))}`;
      const res = await askJSON(prompt);
      for(const s of res){ if(!validSugg(s)) continue; const t=findTx(s.id); if(!t || t.cat!=='uncat') continue; t.book=s.book; t.cat=s.cat; if(s.cat!=='uncat'){ saveTx(t); applied++; } }
      done += batch.length; const p=$('#aiProg'); if(p) p.textContent = `${done} of ${list.length} reviewed…`;
    }
    close(); render(); toast(`Categorized ${applied} of ${list.length}. Review anything that looks off.`, 4000);
  }catch(e){ close(); toast(e && e.code==='not_granted' ? 'Claude access was declined.' : e && e.code==='rate_limited' ? 'Claude is busy — try again in a minute.' : 'Auto-categorize didn’t finish: '+(e.message||e), 4500); render(); }
}
async function aiScan(){
  const list = yearTx(S.year).filter(t=> t.dir==='out' && (t.cat==='uncat' || (t.book==='personal' && !PERC[t.cat]?.ded && !PERC[t.cat]?.pay && t.cat!=='transfer' && t.cat!=='savings'))).slice(0,250);
  S.ai = {busy:true}; render();
  if(!list.length){ S.ai={sugg:[]}; render(); return; }
  try{
    const prompt = `You are a US tax preparer reviewing a self-employed person's books for missed deductions.
${catalogText()}
Below are expenses currently in the personal book or uncategorized. Flag ONLY those that are likely (a) business expenses for one of the listed businesses, or (b) personal tax-deductible items (charity to a registered nonprofit or masjid, medical, HSA, IRA, student loan interest, property tax, mortgage interest, self-employed health insurance, estimated tax payments). Skip ordinary personal spending. Be conservative.
Return ONLY a JSON array: [{"id":"...","book":"...","cat":"...","reason":"under 12 words"}].
Expenses:
${JSON.stringify(list.map(t=>({id:t.id, date:t.date, desc:t.desc, amount:t.amount, book:t.book, cat:t.cat})))}`;
    const res = await askJSON(prompt);
    S.ai = {sugg: res.filter(validSugg).filter(s=>{const t=findTx(s.id); return t && !(t.book===s.book && t.cat===s.cat);})};
  }catch(e){ S.ai = {err: e && e.code==='not_granted' ? 'Claude access was declined.' : 'The scan didn’t finish — try again. ('+(e.message||e)+')'}; }
  render();
}
function aiApply(i){ const s=S.ai.sugg[i]; const t=findTx(s.id); if(!t) return; t.book=s.book; t.cat=s.cat; saveTx(t); s.applied=true; }

// ───────────────────────── Do my taxes ─────────────────────────
function numF(key, label, hint, fb){ const P=profile(S.year); const v=P[key]; return `<label class="fld">${label}<input type="number" step="0.01" min="0" data-bind="${key}" value="${v||''}" placeholder="0">${fb?`<span class="books">+ ${fmt(fb)} from your books</span>`:''}${hint?`<small>${hint}</small>`:''}</label>`; }
function chkF(key, label){ const P=profile(S.year); return `<label class="chk"><input type="checkbox" data-bind="${key}" ${P[key]?'checked':''}> ${label}</label>`; }
VIEWS.taxes = function(){
  const T = compute(); const P = T.P; const fb = T.fromBooks; const tab=S.taxTab;
  const tabs=[['interview','1 · Answer questions'],['forms','2 · Review forms'],['file','3 · File']];
  let body='';
  if(tab==='interview') body = `<div class="taxlayout"><div class="stack">
    <div class="card"><h2>About you</h2><div class="fields">
      <label class="fld">Filing status<select data-bind="filing">${Object.entries(FILING).map(([k,v])=>`<option value="${k}"${P.filing===k?' selected':''}>${v}</option>`).join('')}</select></label>
      ${numF('kids','Children under 17','Qualifying children for the $2,200 Child Tax Credit')}
      ${numF('otherDeps','Other dependents','$500 credit each (older kids, parents)')}
    </div><div class="row" style="margin-top:10px">${chkF('you65','I’m 65 or older')}${(P.filing==='mfj'||P.filing==='mfs')?chkF('spouse65','Spouse is 65 or older'):''}</div></div>
    <div class="card"><h2>Income</h2><p class="small muted" style="margin-top:0">Business income comes from your books automatically (${fmt(T.seNet)} net profit). Add totals from forms you receive.</p><div class="fields">
      ${numF('w2','W-2 wages (box 1)','Add all W-2s together (both spouses if joint)')}
      ${numF('w2Fed','Federal tax withheld (W-2 box 2)')}
      ${numF('w2State','State tax withheld (W-2 box 17)')}
      ${numF('interest','Interest (1099-INT)','',fb.interest)}
      ${numF('ordDiv','Ordinary dividends (1099-DIV 1a)','',fb.ordDiv)}
      ${numF('qualDiv','Qualified dividends (1099-DIV 1b)','Taxed at lower rates')}
      <label class="fld">Long-term capital gain/loss<input type="number" step="0.01" data-bind="ltcg" value="${P.ltcg||''}" placeholder="0"><small>Held over 1 year; negative for a loss</small></label>
      <label class="fld">Short-term capital gain/loss<input type="number" step="0.01" data-bind="stcg" value="${P.stcg||''}" placeholder="0"></label>
      ${numF('unemployment','Unemployment (1099-G)')}
      ${numF('otherIncome','Other taxable income','Prizes, jury duty, 1099-MISC other',fb.otherIncome)}
    </div></div>
    <div class="card"><h2>New deductions (2025–2028)</h2><p class="small muted" style="margin-top:0">These are taken even if you don’t itemize. Tips and overtime are already in your W-2 wages — enter the qualifying part here.</p><div class="fields">
      ${numF('tips','Qualified tips','Up to $25,000; phases out above $150k ($300k joint)')}
      ${numF('overtime','Qualified overtime premium','The “half” in time-and-a-half; up to $12,500 ($25,000 joint)')}
      ${numF('carLoanInt','Car loan interest','New US-assembled personal vehicle bought after 2024; up to $10,000',fb.carLoanInt)}
    </div>${T.n65?`<p class="small">Senior deduction applied automatically: <b>${fmt(T.s1a.senior)}</b>.</p>`:''}</div>
    <div class="card"><h2>Adjustments</h2><div class="fields">
      ${numF('hsa','HSA contributions','Outside payroll only; limit '+fmt(P.hsaFamily?T.R.hsa.family:T.R.hsa.self),fb.hsa)}
      ${numF('ira','Traditional IRA','Limit '+fmt(T.R.ira)+'; may be limited if you have a workplace plan',fb.ira)}
      ${numF('studentLoan','Student loan interest (1098-E)','Up to $2,500; phases out at higher incomes',fb.studentLoan)}
      ${numF('seHealth','Self-employed health insurance','',fb.seHealth)}
      ${numF('sep','SEP-IRA / Solo 401(k)','',fb.sep)}
    </div><div style="margin-top:10px">${chkF('hsaFamily','My HSA covers family (higher limit)')}</div></div>
    <div class="card"><h2>Itemized deductions</h2><p class="small muted" style="margin-top:0">Only used if they beat your standard deduction (${fmt(T.standardDed)}).</p><div class="fields">
      ${numF('mortgage','Mortgage interest (1098)','',fb.mortgage)}
      ${numF('propTax','Property tax','',fb.propTax)}
      ${numF('stateTaxPaid','Other state/local income tax paid','Prior-year balance paid, etc.',fb.stateTaxPaid)}
      ${numF('medical','Medical & dental','',fb.medical)}
      ${numF('charityCash','Charity – cash','',fb.charityCash)}
      ${numF('charityNon','Charity – goods','',fb.charityNon)}
    </div><div style="margin-top:10px">${chkF('forceItemize','Itemize even if the standard deduction is bigger')}</div></div>
    <div class="card"><h2>Payments & state</h2><div class="fields">
      <label class="fld">Q1 estimated payment<input type="number" step="0.01" data-bind="est.0" value="${P.est[0]||''}" placeholder="0">${T.estFedQ[0]?`<span class="books">+ ${fmt(T.estFedQ[0])} from your books</span>`:''}</label>
      <label class="fld">Q2 estimated payment<input type="number" step="0.01" data-bind="est.1" value="${P.est[1]||''}" placeholder="0">${T.estFedQ[1]?`<span class="books">+ ${fmt(T.estFedQ[1])} from your books</span>`:''}</label>
      <label class="fld">Q3 estimated payment<input type="number" step="0.01" data-bind="est.2" value="${P.est[2]||''}" placeholder="0">${T.estFedQ[2]?`<span class="books">+ ${fmt(T.estFedQ[2])} from your books</span>`:''}</label>
      <label class="fld">Q4 estimated payment<input type="number" step="0.01" data-bind="est.3" value="${P.est[3]||''}" placeholder="0">${T.estFedQ[3]?`<span class="books">+ ${fmt(T.estFedQ[3])} from your books</span>`:''}<small>Paid by Jan 15 next year</small></label>
      ${numF('priorTax',`${S.year-1} total tax`,'Form 1040 “total tax” line — used for safe harbor')}
      ${numF('priorAGI',`${S.year-1} AGI`)}
      <label class="fld">State income tax rate %<input type="number" step="0.01" data-bind="stateRate" value="${P.stateRate||''}" placeholder="e.g. 4.25"><small>Flat-rate estimate on AGI</small></label>
      <label class="fld">City/local income tax rate %<input type="number" step="0.01" data-bind="localRate" value="${P.localRate||''}" placeholder="0"></label>
      ${numF('stateEstPaid','State estimated payments','',T.estState)}
    </div></div>
   </div><div class="sticky" id="results"></div></div>`;
  if(tab==='forms') body = formsHTML(T);
  if(tab==='file') body = fileHTML(T);
  return `<div class="row"><div><h1>Do my ${S.year} taxes</h1><p class="sub">Answer what applies — your books fill in the rest. Results update as you type.</p></div></div>
   <div class="tabs">${tabs.map(([k,l])=>`<button class="${tab===k?'on':''}" data-act="taxTab" data-t="${k}">${l}</button>`).join('')}</div>${body}`;
};
function resultsHTML(T){
  const b=T.balance;
  return `<div class="card"><div class="small muted">${b>=0?'Estimated federal refund':'Estimated federal amount owed'}</div><div class="result-big num ${b>=0?'pos':'neg'}">${fmt(Math.abs(b))}</div>
   <div style="margin-top:10px">
   <div class="kv"><span>Total income</span><span>${fmt(T.totalIncome)}</span></div>
   <div class="kv"><span>Adjustments</span><span>−${fmt(T.adjustments)}</span></div>
   <div class="kv"><span><b>AGI</b></span><span>${fmt(T.agi)}</span></div>
   <div class="kv"><span>${T.itemize?'Itemized':'Standard'} deduction</span><span>−${fmt(T.deduction)}</span></div>
   ${T.sched1A?`<div class="kv"><span>Tips/overtime/car/senior</span><span>−${fmt(T.sched1A)}</span></div>`:''}
   ${T.nonItemCharity?`<div class="kv"><span>Cash charity (non-itemizer)</span><span>−${fmt(T.nonItemCharity)}</span></div>`:''}
   ${T.qbi?`<div class="kv"><span>QBI deduction</span><span>−${fmt(T.qbi)}</span></div>`:''}
   <div class="kv"><span><b>Taxable income</b></span><span>${fmt(T.taxable)}</span></div>
   <div class="kv"><span>Income tax</span><span>${fmt(T.incomeTax)}</span></div>
   ${T.ctcNonref?`<div class="kv"><span>Child/dependent credits</span><span>−${fmt(T.ctcNonref)}</span></div>`:''}
   ${T.seTax?`<div class="kv"><span>Self-employment tax</span><span>${fmt(T.seTax)}</span></div>`:''}
   ${T.addlMed?`<div class="kv"><span>Additional Medicare tax</span><span>${fmt(T.addlMed)}</span></div>`:''}
   <div class="kv"><span><b>Total tax</b></span><span><b>${fmt(T.totalTax)}</b></span></div>
   <div class="kv"><span>Withholding + payments</span><span>${fmt(T.payments)}</span></div>
   </div>
   <div class="small muted" style="margin-top:10px">${pctf(T.effective)} effective rate · ${Math.round(T.marginal*100)}% bracket</div>
   ${(T.P.stateRate||T.P.localRate)?`<div class="kv" style="margin-top:8px"><span>State/local (rough)</span><span>${fmt(T.stateTax)} tax · ${T.statePaid-T.stateTax>=0?'refund ':'owe '}${fmt(Math.abs(T.statePaid-T.stateTax))}</span></div>`:''}
   </div>
   ${T.warn.map(w=>`<div class="banner w" style="margin-top:10px;font-size:12px">${esc(w)}</div>`).join('')}
   <button class="btn" style="margin-top:12px;width:100%" data-act="taxTab" data-t="forms">Review forms →</button>`;
}
AFTER.taxes = function(){ const r=$('#results'); if(r) r.innerHTML = resultsHTML(compute()); };
function fl(ln,label,amt,total){ return `<div class="form-line${total?' total':''}"><span class="ln">${ln}</span><span>${label}</span><span class="amt">${fmt(amt)}</span></div>`; }
function formsHTML(T){
  const sec = (title, sub, inner) => `<div class="card" style="margin-bottom:14px"><div class="row"><h2 style="margin:0">${title}</h2><div class="spacer"></div><span class="small muted">${sub}</span></div><div style="margin-top:8px">${inner}</div></div>`;
  let h = `<div class="banner i">Copy these into your filing software or IRS Free File Fillable Forms. Line numbers follow the ${S.year} forms; a few may move when the IRS finalizes them.</div>`;
  h += sec('Form 1040', 'U.S. Individual Income Tax Return',
    fl('1a','Wages (W-2 box 1)',T.P.w2) + fl('2b','Taxable interest',T.interest) + fl('3a','Qualified dividends',T.qualDiv) + fl('3b','Ordinary dividends',T.ordDiv) +
    fl('7','Capital gain or (loss)',T.capLine) + fl('8','Additional income (Schedule 1)',T.sched1Income) + fl('9','Total income',T.totalIncome,1) +
    fl('10','Adjustments to income (Schedule 1)',T.adjustments) + fl('11','Adjusted gross income',T.agi,1) +
    fl('12',T.itemize?'Itemized deductions (Schedule A)':'Standard deduction'+(T.n65?' (incl. 65+)':''),T.deduction) +
    (T.nonItemCharity?fl('12','Charitable deduction for non-itemizers',T.nonItemCharity):'') +
    (T.sched1A?fl('13b','Schedule 1-A deductions (tips, overtime, car loan, senior)',T.sched1A):'') +
    fl('13','Qualified business income deduction (Form 8995)',T.qbi) + fl('15','Taxable income',T.taxable,1) +
    fl('16','Tax',T.incomeTax) + fl('19','Child tax credit / credit for other dependents',T.ctcNonref) +
    fl('23','Other taxes incl. self-employment tax (Schedule 2)',T.otherTaxes) + fl('24','Total tax',T.totalTax,1) +
    fl('25a','Federal income tax withheld (W-2)',T.P.w2Fed) + (T.addlMedWithheld?fl('25c','Additional Medicare tax withheld (Form 8959)',T.addlMedWithheld):'') +
    fl('26','Estimated tax payments',T.estTotal) + fl('28','Additional child tax credit (refundable)',T.actc) + fl('33','Total payments',T.payments,1) +
    (T.balance>=0 ? fl('34','Overpaid — refund',T.balance,1) : fl('37','Amount you owe',-T.balance,1)));
  for(const b of T.biz){
    h += sec(`Schedule C — ${esc(b.name)}`, 'Profit or Loss From Business',
      fl('1','Gross receipts or sales',b.gross) + fl('2','Returns and allowances',b.returns) + fl('3','Subtract line 2 from line 1',b.l3) +
      fl('4','Cost of goods sold',b.cogs) + fl('5','Gross profit',b.l5) + fl('6','Other income',b.l6) + fl('7','Gross income',b.l7,1) +
      BIZ_EXP_LINES.map(([ln,l])=> b.lines[ln]?fl(ln,l,b.lines[ln]):'').join('') +
      fl('28','Total expenses',b.l28,1) + fl('29','Tentative profit or (loss)',b.l29) + fl('30',`Business use of home (simplified: ${b.sqft} sq ft)`,b.homeOffice) + fl('31','Net profit or (loss)',b.l31,1) +
      (b.standard&&b.miles?`<p class="small muted">Part IV: ${Math.round(b.miles).toLocaleString()} business miles at the standard rate.</p>`:'') +
      (b.lines['27a']?`<p class="small muted">Part V detail: ${Object.entries({software:'Software & hosting',phone:'Phone & internet',education:'Training',bank_fees:'Bank & processing fees',shipping:'Shipping',dues:'Dues & subscriptions',other_exp:'Other'}).filter(([k])=>b.other[k]).map(([k,l])=>`${l} ${fmt(b.other[k])}`).join(' · ')}</p>`:''));
  }
  if(T.seTax || T.seNet) h += sec('Schedule SE','Self-Employment Tax',
    fl('2','Net profit from Schedule C',T.seNet) + fl('4a','× 92.35%',T.seNet>0?T.seNet*0.9235:0) + fl('6','Net earnings from self-employment',T.seEarn) +
    fl('10','Social Security portion (12.4%, up to '+fmt(T.R.ssBase)+' minus W-2 wages)',T.ssTax) + fl('11','Medicare portion (2.9%)',T.medTax) + fl('12','Self-employment tax → Schedule 2',T.seTax,1) + fl('13','Deduction for half → Schedule 1',T.halfSE));
  h += sec('Schedule 1','Additional Income and Adjustments',
    fl('3','Business income (Schedule C)',T.seNet) + fl('7','Unemployment',T.unemployment) + fl('8z','Other income',T.other) + fl('10','Total additional income',T.sched1Income,1) +
    fl('13','HSA deduction',T.hsa) + fl('15','Deductible part of SE tax',T.halfSE) + fl('16','SEP, SIMPLE, qualified plans',T.sep) + fl('17','SE health insurance',T.seHealth) +
    fl('20','IRA deduction',T.ira) + fl('21','Student loan interest',T.studentLoan) + fl('26','Total adjustments',T.adjustments,1));
  if(T.sched1A) h += sec('Schedule 1-A','Additional Deductions (2025–2028)', fl('','No tax on tips',T.s1a.tips)+fl('','No tax on overtime',T.s1a.overtime)+fl('','Car loan interest',T.s1a.carLoan)+fl('','Enhanced deduction for seniors',T.s1a.senior)+fl('','Total',T.sched1A,1));
  h += sec('Schedule A', T.itemize?'Itemizing':'Not needed — standard deduction is larger',
    fl('1','Medical and dental expenses',T.medicalIn) + fl('4','Deductible medical (above 7.5% of AGI)',T.medical) + fl('5','State/local taxes (before cap)',T.saltRaw) + fl('5e','SALT after cap',T.salt) +
    fl('8a','Home mortgage interest',T.mortgage) + fl('11','Gifts by cash',T.charityCash) + fl('12','Other than cash',T.charityNon) + (T.R.charityFloor?fl('14','Charity after 0.5%-of-AGI floor',T.charityItem):'') + fl('17','Total itemized',T.itemized,1));
  if(T.qbi) h += sec('Form 8995','Qualified Business Income Deduction', fl('','Qualified business income',T.qbiBase) + fl('','20% of QBI',T.qbiBase*0.2) + fl('','Limit: 20% of taxable income before QBI (less capital gains)',0.2*Math.max(0,T.taxableBeforeQBI-T.pref)) + fl('15','QBI deduction',T.qbi,1));
  if(T.ctcTotal) h += sec('Schedule 8812','Credits for Qualifying Children and Other Dependents', fl('','Credit before phase-out',T.ctcMax) + fl('','After phase-out',T.ctcTotal) + fl('','Used against tax',T.ctcNonref) + fl('','Refundable additional child tax credit',T.actc,1));
  h += `<div class="row"><button class="btn primary" data-act="copySummary">Copy summary</button><button class="btn" data-act="dlSummary">Download summary</button><button class="btn" data-act="dlCSV">Download ${S.year} transactions (CSV)</button></div>`;
  return h;
}
function fileHTML(T){
  return `<div class="grid g2"><div class="card"><h2>How to file</h2>
   <ol style="padding-left:18px;margin:0;line-height:1.8">
    <li>Finish categorizing every transaction (no “Uncategorized” left).</li>
    <li>Review the forms tab and download the summary.</li>
    <li>File with one of these, entering the numbers from your worksheets:
      <ul><li><a href="https://www.irs.gov/filing/free-file-do-your-federal-taxes-for-free" target="_blank" rel="noopener">IRS Free File</a> — free guided software if your income qualifies</li>
      <li><a href="https://www.irs.gov/e-file-providers/free-file-fillable-forms" target="_blank" rel="noopener">Free File Fillable Forms</a> — free at any income; you type the form lines in yourself</li>
      <li>Paid software or a CPA/enrolled agent — hand them the downloaded summary and CSV</li></ul></li>
    <li>${T.R.fileBy} is the deadline for ${S.year} returns. Need more time? File Form 4868 — but pay what you owe by the deadline.</li>
    <li>Pay a balance at <a href="https://www.irs.gov/payments/direct-pay" target="_blank" rel="noopener">IRS Direct Pay</a>.</li>
   </ol></div>
   <div class="card"><h2>Checklist</h2>
    ${[['All W-2s, 1099-NEC/K/MISC, 1099-INT/DIV/B entered', T.P.w2||T.interest||T.seNet],['Every transaction categorized', !yearTx(S.year).some(t=>t.cat==='uncat')],['Mileage log complete', allMiles().some(m=>m.date.startsWith(String(S.year)))],['Estimated payments recorded', T.estTotal>0 || T.seNet<=0],['Prior-year tax entered (safe harbor)', T.priorTax>0],['Receipts saved for write-offs', null],['Bank account info for direct deposit', null]].map(([l,ok])=>`<div class="kv"><span>${l}</span><span>${ok===null?'<span class="pill">Check</span>':ok?'<span class="pill g">Done</span>':'<span class="pill w">To do</span>'}</span></div>`).join('')}
    <p class="small muted">Got a 1099-K from PayPal, Stripe, Etsy, or Square? Make sure those sales are in your business book — the IRS matches 1099-K totals to your Schedule C gross receipts.</p>
   </div></div>`;
}
function summaryText(T){
  const L=[]; const a=(l,v)=>L.push(l.padEnd(52,'.')+' '+fmt(v).padStart(12));
  L.push(`BOOKS & TAXES — ${S.year} FEDERAL TAX SUMMARY (estimate)`, `Filing status: ${FILING[T.fs]}`, '');
  L.push('FORM 1040'); a('1a Wages',T.P.w2); a('2b Taxable interest',T.interest); a('3a Qualified dividends',T.qualDiv); a('3b Ordinary dividends',T.ordDiv); a('7 Capital gain/loss',T.capLine); a('8 Schedule 1 income',T.sched1Income); a('9 Total income',T.totalIncome); a('10 Adjustments',T.adjustments); a('11 AGI',T.agi); a('12 '+(T.itemize?'Itemized':'Standard')+' deduction',T.deduction); if(T.nonItemCharity) a('   Non-itemizer charitable',T.nonItemCharity); if(T.sched1A) a('13b Schedule 1-A',T.sched1A); a('13 QBI deduction',T.qbi); a('15 Taxable income',T.taxable); a('16 Tax',T.incomeTax); a('19 Child/dependent credit',T.ctcNonref); a('23 Other taxes (SE, Addl Medicare)',T.otherTaxes); a('24 Total tax',T.totalTax); a('25 Withholding',T.P.w2Fed+T.addlMedWithheld); a('26 Estimated payments',T.estTotal); a('28 Additional child tax credit',T.actc); a('33 Total payments',T.payments); a(T.balance>=0?'34 Refund':'37 Amount owed',Math.abs(T.balance));
  for(const b of T.biz){ L.push('',`SCHEDULE C — ${b.name}`); a('1 Gross receipts',b.gross); a('2 Returns',b.returns); a('4 COGS',b.cogs); a('7 Gross income',b.l7); for(const [ln,l] of BIZ_EXP_LINES) if(b.lines[ln]) a(ln+' '+l,b.lines[ln]); a('28 Total expenses',b.l28); a('30 Home office',b.homeOffice); a('31 Net profit',b.l31); if(b.miles) L.push(`   Business miles: ${Math.round(b.miles)}`); }
  if(T.seTax){ L.push('','SCHEDULE SE'); a('6 Net SE earnings',T.seEarn); a('12 SE tax',T.seTax); a('13 Half SE deduction',T.halfSE); }
  L.push('','SCHEDULE 1 ADJUSTMENTS'); a('HSA',T.hsa); a('Half SE tax',T.halfSE); a('SEP/Solo 401k',T.sep); a('SE health insurance',T.seHealth); a('IRA',T.ira); a('Student loan interest',T.studentLoan);
  if(T.itemize){ L.push('','SCHEDULE A'); a('Medical (deductible)',T.medical); a('SALT (after cap)',T.salt); a('Mortgage interest',T.mortgage); a('Charity',T.charityItem); }
  if(T.warn.length){ L.push('','NOTES'); T.warn.forEach(w=>L.push('- '+w)); }
  L.push('','Estimate prepared with Books & Taxes. Not tax advice — verify against IRS instructions before filing.');
  return L.join('\n');
}
function txCSV(){
  const rows=[['Date','Description','Money','Amount','Book','Category','Schedule C line','Business %','Deductible','Note']];
  for(const t of yearTx(S.year).sort((a,b)=>a.date.localeCompare(b.date))){ const c=(t.book==='personal'?PERC:BIZC)[t.cat]; rows.push([t.date,t.desc,t.dir,n0(t.amount).toFixed(2),bookName(t.book),c?c.name:'',t.book!=='personal'&&c&&c.line?c.line:'',t.book!=='personal'?(t.pct==null?100:t.pct):'',deductibleAmt(t).toFixed(2),t.note||'']); }
  return rows.map(r=>r.map(v=>{ v=String(v); return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v; }).join(',')).join('\n');
}
// ───────────────────────── Quarterly estimates ─────────────────────────
VIEWS.estimates = function(){
  const me = monthsElapsed(S.year); const canProject = me>0 && me<12;
  const T = compute(S.year, S.project&&canProject?{scale:12/me}:undefined); const per = T.needFromEst/4; const td=today();
  let cum=0, cumPaid=0;
  const rows = T.R.due.map((d,i)=>{ cum+=per; cumPaid+=T.estQ[i]; const short = cum-cumPaid; const past = d < td;
    const st = cumPaid >= cum-1 ? '<span class="pill g">On track</span>' : past ? '<span class="pill b">Behind '+fmt(short)+'</span>' : '<span class="pill w">Due '+fmt(short)+'</span>';
    return `<tr><td><b>Q${i+1}</b></td><td class="num">${new Date(d+'T12:00:00').toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}</td><td class="r num">${fmt(per)}</td><td class="r"><input type="number" step="0.01" style="width:110px;text-align:right" data-bind="est.${i}" value="${T.P.est[i]||''}" placeholder="0">${T.estFedQ[i]?`<div class="small books" style="color:var(--accent)">+ ${fmt(T.estFedQ[i])} from books</div>`:''}</td><td>${st}</td></tr>`; }).join('');
  const prior = T.priorTax>0;
  return `<div class="row"><div><h1>Quarterly estimated taxes</h1><p class="sub">Self-employed income has no withholding, so the IRS expects payments four times a year.</p></div><div class="spacer"></div>${canProject?`<label class="chk"><input type="checkbox" data-act="project" ${S.project?'checked':''}> Project full year</label>`:''}</div>
   <div class="grid g3">
    <div class="card tile"><div class="lbl">Projected ${S.year} total tax</div><div class="val num">${fmt(T.totalTax)}</div><div class="note">income + self-employment tax</div></div>
    <div class="card tile"><div class="lbl">Required to avoid penalty</div><div class="val num">${fmt(T.requiredAnnual)}</div><div class="note">${prior?`lesser of 90% this year or ${n0(T.P.priorAGI)>150000?'110':'100'}% of last year`:'90% of this year — add last year’s tax to lower this'}</div></div>
    <div class="card tile"><div class="lbl">Needed from estimates</div><div class="val num">${fmt(T.needFromEst)}</div><div class="note">after W-2 withholding</div></div>
   </div>
   <div class="card" style="margin-top:14px"><table><tr><th>Quarter</th><th>Due</th><th class="r">Suggested</th><th class="r">Paid</th><th>Status</th></tr>${rows}</table>
    ${!prior?`<div class="banner i" style="margin-top:12px">Enter last year’s total tax on the <a href="#taxes" data-act="nav" data-v="taxes">tax return page</a> (Payments section). Paying 100% of it (110% if AGI was over $150k) protects you from penalties even if this year is bigger.</div>`:''}
    <p class="small muted">Pay at <a href="https://www.irs.gov/payments/direct-pay" target="_blank" rel="noopener">IRS Direct Pay</a> (choose “Estimated tax”, Form 1040-ES, year ${S.year}). Record it here or as a “Federal estimated tax payment” transaction. W-2 earners can also raise withholding instead — withholding counts as paid evenly through the year.</p></div>`;
};

// ───────────────────────── Businesses & rules ─────────────────────────
VIEWS.setup = function(){
  const st = settings();
  return `<h1>Businesses &amp; rules</h1><p class="sub">Each business gets its own Schedule C. Sole proprietors and single-member LLCs (taxed by default) file this way.</p>
  <div class="card"><div class="row"><h2 style="margin:0">Businesses</h2><div class="spacer"></div><button class="btn primary" data-act="addBiz">+ Add business</button></div>
   ${st.businesses.length?`<table style="margin-top:10px"><tr><th>Name</th><th>What it does</th><th>Vehicle method</th><th class="r">Home office sq ft</th><th></th></tr>${st.businesses.map(b=>`<tr data-biz="${b.id}"><td><input type="text" data-bz="name" value="${esc(b.name)}"></td><td><input type="text" data-bz="desc" value="${esc(b.desc||'')}" placeholder="e.g. online clothing store" style="width:100%"></td><td><select data-bz="vehicle"><option value="standard"${b.vehicle!=='actual'?' selected':''}>Standard mileage</option><option value="actual"${b.vehicle==='actual'?' selected':''}>Actual expenses</option></select></td><td class="r"><input type="number" data-bz="sqft" value="${b.sqft||''}" min="0" max="300" style="width:80px" placeholder="0"></td><td class="r"><button class="btn sm ghost danger" data-act="delBiz">Remove</button></td></tr>`).join('')}</table><p class="small muted">Home office uses the simplified method ($5/sq ft, max 300 sq ft). The space must be used regularly and only for this business.</p>`:'<p class="muted">No businesses yet. Add one to start tracking write-offs.</p>'}
  </div>
  <div class="card" style="margin-top:14px"><div class="row"><h2 style="margin:0">Auto-categorize rules</h2><div class="spacer"></div><button class="btn" data-act="addRule">+ Add rule</button></div>
   <p class="small muted">When a description contains the text, the transaction goes to that book and category — on import and when you add it.</p>
   ${(st.rules||[]).length?`<table><tr><th>Description contains</th><th>Book</th><th>Category</th><th class="r">Bus. %</th><th></th></tr>${st.rules.map(r=>`<tr data-rule="${r.id}"><td><input type="text" data-rl="match" value="${esc(r.match)}"></td><td><select data-rl="book">${bookOptions(r.book)}</select></td><td><select data-rl="cat">${catOptions(r.book,r.cat)}</select></td><td class="r"><input type="number" data-rl="pct" value="${r.pct==null?100:r.pct}" style="width:64px"></td><td class="r"><button class="btn sm" data-act="runRule">Apply to existing</button> <button class="btn sm ghost danger" data-act="delRule">✕</button></td></tr>`).join('')}</table>`:'<p class="muted">No rules yet. Tip: select transactions on the Transactions page and click “Make a rule”.</p>'}
  </div>
  <div class="card" style="margin-top:14px"><h2>Backup &amp; data</h2>
   <div class="row"><button class="btn" data-act="dlBackup">Download full backup (.json)</button><label class="btn">Restore from backup<input type="file" accept=".json,application/json" id="restoreFile" style="display:none"></label><button class="btn" data-act="dlCSV">Download ${S.year} CSV</button><div class="spacer"></div><button class="btn danger" data-act="wipeYear">Delete ${S.year} transactions</button></div>
   <p class="small muted">${Store.mode==='cloud'?'Your books are stored in your private account and sync across your devices.':'Your data is saved only on this device. Download backups regularly.'}</p></div>${accountCard()}`;
};
AFTER.setup = function(){
  const f=$('#restoreFile'); if(f) f.addEventListener('change', ()=>{ const file=f.files[0]; if(!file) return; const r=new FileReader(); r.onload=async()=>{ try{ const data=JSON.parse(r.result); if(!data||typeof data.docs!=='object') throw 0; if(!await confirmBox('Restore this backup? It replaces matching months and settings.','Restore')) return; for(const [k,v] of Object.entries(data.docs)){ if(!/^(settings|profile-\d{4}|tx-\d{4}-\d{2}|mi-\d{4})$/.test(k)) continue; Store.docs[k]=v; Store.touch(k); } render(); toast('Backup restored'); }catch(e){ toast('That file isn’t a Books & Taxes backup.'); } }; r.readAsText(file); });
};

// ───────────────────────── Events ─────────────────────────
const ACT = {
  nav: el => { if(el.dataset.v==='import') S.imp=null; setView(el.dataset.v); },
  addTx: () => txForm(),
  editTx: el => txForm(clone(findTx(el.closest('tr').dataset.id))),
  reviewUncat: () => { S.tx.only='uncat'; S.tx.book='all'; setView('transactions'); },
  project: el => { S.project = el.checked; render(); },
  toggleTable: () => { S.showTable=!S.showTable; render(); },
  more: () => { S.tx.limit += 300; render(); },
  sel: el => { const id=el.closest('tr').dataset.id; el.checked ? S.tx.sel.add(id) : S.tx.sel.delete(id); render(); },
  selAll: el => { const ids=[...document.querySelectorAll('tr[data-id]')].map(r=>r.dataset.id); ids.forEach(id=> el.checked?S.tx.sel.add(id):S.tx.sel.delete(id)); render(); },
  selNone: () => { S.tx.sel.clear(); render(); },
  bulkApply: () => { const book=$('#bulkBook').value, cat=$('#bulkCat').value; for(const id of S.tx.sel){ const t=findTx(id); if(t){ t.book=book; t.cat=cat; saveTx(t);} } toast(`Updated ${S.tx.sel.size}`); S.tx.sel.clear(); render(); },
  bulkDel: async () => { if(!await confirmBox(`Delete ${S.tx.sel.size} transactions?`,'Delete',true)) return; deleteTx([...S.tx.sel]); S.tx.sel.clear(); render(); },
  bulkRule: () => { const t=findTx([...S.tx.sel][0]); const book=$('#bulkBook').value, cat=$('#bulkCat').value; const st=settings(); st.rules=st.rules||[]; const words=(t?.desc||'').replace(/[0-9#*]+/g,' ').trim().split(/\s+/).slice(0,2).join(' '); st.rules.push({id:uid(), match:words, book, cat, pct:100}); Store.touch('settings'); toast('Rule added — edit it under Businesses & rules'); ACT.bulkApply(); },
  aiCat: () => aiCategorize(),
  aiScan: () => aiScan(),
  aiApply: el => { aiApply(+el.dataset.i); render(); },
  aiApplyAll: () => { S.ai.sugg.forEach((s,i)=>!s.applied && aiApply(i)); render(); toast('Applied'); },
  csvPaste: () => { const v=$('#csvPaste').value; if(v.trim()) startImport(v,'Pasted text'); },
  impCancel: () => { S.imp=null; render(); },
  impGo: () => { const {items}=buildImport(); items.forEach(saveTx); const n=items.length, un=items.filter(t=>t.cat==='uncat').length; S.imp=null; S.tx.only = un?'uncat':''; S.tx.book='all'; setView('transactions'); toast(`Imported ${n}. ${un?un+' need a category.':''}`, 4000); },
  woTab: el => { S.woTab=el.dataset.t; render(); },
  taxTab: el => { S.taxTab=el.dataset.t; render(); window.scrollTo(0,0); },
  addMile: () => { let miles=n0($('#miMiles').value); if(!miles){ toast('Enter miles'); return; } if($('#miRound').checked) miles*=2; const date=$('#miDate').value; if(!date) return; saveMile({id:uid(), date, biz:$('#miBiz').value, purpose:$('#miPurpose').value.trim(), route:$('#miRoute').value.trim(), miles}); render(); toast('Trip logged'); },
  delMile: el => { deleteMile(el.dataset.id); render(); },
  finderAdd: el => { const b=settings().businesses[0]; if(!b){ toast('Add a business first'); setView('setup'); return; } txForm({id:uid(), date:S.year===new Date().getFullYear()?today():S.year+'-01-01', desc:'', amount:'', dir:'out', book:b.id, cat:el.dataset.cat, pct:100, note:''}); },
  finderAddP: el => txForm({id:uid(), date:S.year===new Date().getFullYear()?today():S.year+'-01-01', desc:'', amount:'', dir:'out', book:'personal', cat:el.dataset.cat, pct:100, note:''}),
  copySummary: async () => { try{ await navigator.clipboard.writeText(summaryText(compute())); toast('Summary copied'); }catch(e){ download(`tax-summary-${S.year}.txt`, summaryText(compute())); } },
  dlSummary: () => download(`tax-summary-${S.year}.txt`, summaryText(compute())),
  dlCSV: () => download(`transactions-${S.year}.csv`, txCSV()),
  dlBackup: () => { const docs={}; for(const [k,v] of Object.entries(Store.docs)) if(!v._deleted) docs[k]=v; download(`books-taxes-backup-${today()}.json`, JSON.stringify({app:'books-taxes', v:1, exported:new Date().toISOString(), docs}, null, 1)); },
  wipeYear: async () => { if(!await confirmBox(`Delete every ${S.year} transaction and mileage entry? Download a backup first if you might need them.`,'Delete all',true)) return; for(const k of Object.keys(Store.docs)) if(k.startsWith('tx-'+S.year)||k==='mi-'+S.year) Store.remove(k); render(); toast('Deleted'); },
  addBiz: () => modal(`<h2>Add a business</h2><div class="fields" style="grid-template-columns:1fr"><label class="fld">Business name<input type="text" name="name" placeholder="e.g. My LLC"></label><label class="fld">What it does<input type="text" name="desc" placeholder="e.g. sells clothing and cologne online; builds apps"><small>Helps Claude categorize transactions</small></label><label class="fld">Home office square feet (optional)<input type="number" name="sqft" min="0" max="300" placeholder="0"></label></div><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-x="c">Cancel</button><button class="btn primary" data-x="s">Add</button></div>`,
    (m,close)=>{ m.querySelector('[name=name]').focus(); m.addEventListener('click', e=>{ const x=e.target.dataset.x; if(x==='c') close(); if(x==='s'){ const name=m.querySelector('[name=name]').value.trim(); if(!name){ toast('Name it first'); return; } const st=settings(); st.businesses.push({id:'b'+uid().slice(0,6), name, desc:m.querySelector('[name=desc]').value.trim(), vehicle:'standard', sqft:Math.min(300,n0(m.querySelector('[name=sqft]').value))}); Store.touch('settings'); close(); render(); toast('Business added'); } }); }),
  delBiz: async el => { const id=el.closest('tr').dataset.biz; const n=allTx().filter(t=>t.book===id).length; if(!await confirmBox(n?`Remove this business? Its ${n} transactions move to your Personal book as uncategorized.`:'Remove this business?','Remove',true)) return; for(const t of allTx()) if(t.book===id){ t.book='personal'; t.cat='uncat'; saveTx(t);} const st=settings(); st.businesses=st.businesses.filter(b=>b.id!==id); Store.touch('settings'); render(); },
  addRule: () => { const st=settings(); st.rules=st.rules||[]; st.rules.push({id:uid(), match:'', book:st.businesses[0]?.id||'personal', cat:'uncat', pct:100}); Store.touch('settings'); render(); },
  delRule: el => { const st=settings(); st.rules=st.rules.filter(r=>r.id!==el.closest('tr').dataset.rule); Store.touch('settings'); render(); },
  runRule: el => { const r=settings().rules.find(x=>x.id===el.closest('tr').dataset.rule); if(!r||!r.match) return; let n=0; for(const t of allTx()) if((t.desc||'').toLowerCase().includes(r.match.toLowerCase())){ t.book=r.book; t.cat=r.cat; if(r.book!=='personal') t.pct=r.pct; saveTx(t); n++; } toast(`Updated ${n} transactions`); },
};
Object.assign(ACT, AUTH_ACT);
document.addEventListener('click', e => { const el=e.target.closest('[data-act]'); if(!el) return; const a=ACT[el.dataset.act]; if(!a) return; if(el.tagName==='A') e.preventDefault(); if(el.type==='checkbox'){ a(el,e); return; } a(el,e); });
document.addEventListener('change', e => {
  const el=e.target;
  if(el.id==='yearSel'){ S.year=+el.value; S.tx.sel.clear(); S.ai=null; render(); return; }
  if(el.dataset.txf){ S.tx[el.dataset.txf]=el.value; S.tx.limit=300; render(); return; }
  if(el.dataset.txe){ const t=findTx(el.closest('tr').dataset.id); if(!t) return; const k=el.dataset.txe;
    if(k==='book'){ t.book=el.value; t.cat='uncat'; } else if(k==='cat') t.cat=el.value; else if(k==='pct') t.pct=Math.max(0,Math.min(100,n0(el.value)));
    saveTx(t); pendingRender=false; render(); return; }
  if(el.dataset.imp){ const I=S.imp, k=el.dataset.imp; if(k==='book') I.book=el.value; else if(k==='negOut') I.negOut=el.value==='1'; else I.map[k]=+el.value; render(); return; }
  if(el.dataset.bz){ const st=settings(); const b=st.businesses.find(x=>x.id===el.closest('tr').dataset.biz); if(!b) return; const k=el.dataset.bz; b[k] = k==='sqft' ? Math.min(300,Math.max(0,n0(el.value))) : el.value; Store.touch('settings'); return; }
  if(el.dataset.rl){ const st=settings(); const r=st.rules.find(x=>x.id===el.closest('tr').dataset.rule); if(!r) return; const k=el.dataset.rl; r[k] = k==='pct'?n0(el.value):el.value; if(k==='book'){ r.cat='uncat'; el.closest('tr').querySelector('[data-rl=cat]').innerHTML=catOptions(r.book,'uncat'); } Store.touch('settings'); return; }
  if(el.dataset.bind && (el.type==='checkbox' || el.tagName==='SELECT')){ bindVal(el); render(); }
});
document.addEventListener('input', e => {
  const el=e.target;
  if(el.dataset.txf==='q'){ S.tx.q=el.value; clearTimeout(ACT._q); ACT._q=setTimeout(()=>{ const pos=el.selectionStart; render(); const ni=$('[data-txf=q]'); if(ni){ ni.focus(); ni.setSelectionRange(pos,pos);} }, 250); return; }
  if(el.dataset.bind && el.type==='number'){ bindVal(el); const r=$('#results'); if(r) r.innerHTML=resultsHTML(compute()); }
});
function bindVal(el){
  const P=profile(S.year); const key=el.dataset.bind;
  const v = el.type==='checkbox' ? el.checked : el.tagName==='SELECT' ? el.value : (el.value===''?0:+el.value);
  if(key.startsWith('est.')){ P.est = (P.est||[0,0,0,0]).slice(); P.est[+key.slice(4)] = v; } else P[key]=v;
  Store.touch('profile-'+S.year);
}
window.addEventListener('hashchange', ()=>{ const v=location.hash.slice(1); if(VIEWS[v] && v!==S.view){ S.view=v; render(); } });
{ const v=location.hash.slice(1); if(VIEWS[v]) S.view=v; }
var VIEWS;
render();
boot();
