// Books & Taxes — tax engine (pure functions, no DOM)

// ───────────────────────── Tax rules (IRS Rev. Proc. 2024-40 / 2025-32, OBBBA) ─────────────────────────
const RULES = {
  2025: {
    brackets: {
      single: [[11925,.10],[48475,.12],[103350,.22],[197300,.24],[250525,.32],[626350,.35],[Infinity,.37]],
      mfj:    [[23850,.10],[96950,.12],[206700,.22],[394600,.24],[501050,.32],[751600,.35],[Infinity,.37]],
      mfs:    [[11925,.10],[48475,.12],[103350,.22],[197300,.24],[250525,.32],[375800,.35],[Infinity,.37]],
      hoh:    [[17000,.10],[64850,.12],[103350,.22],[197300,.24],[250500,.32],[626350,.35],[Infinity,.37]],
    },
    std: {single:15750, mfj:31500, mfs:15750, hoh:23625},
    addl65: {single:2000, hoh:2000, mfj:1600, mfs:1600},
    cg: {single:[48350,533400], mfj:[96700,600050], mfs:[48350,300000], hoh:[64750,566700]},
    ssBase:176100, mileage:0.70, salt:{cap:40000, phase:500000},
    ctc:2200, ctcRef:1700, ira:7000, hsa:{self:4300, family:8550},
    charityNonItem:null, charityFloor:0, qbiMin:false,
    qbiThreshold:{single:197300, hoh:197300, mfs:197300, mfj:394600},
    due:['2025-04-15','2025-06-16','2025-09-15','2026-01-15'], fileBy:'April 15, 2026'
  },
  2026: {
    brackets: {
      single: [[12400,.10],[50400,.12],[105700,.22],[201775,.24],[256225,.32],[640600,.35],[Infinity,.37]],
      mfj:    [[24800,.10],[100800,.12],[211400,.22],[403550,.24],[512450,.32],[768700,.35],[Infinity,.37]],
      mfs:    [[12400,.10],[50400,.12],[105700,.22],[201775,.24],[256225,.32],[384350,.35],[Infinity,.37]],
      hoh:    [[17700,.10],[67450,.12],[105700,.22],[201750,.24],[256200,.32],[640600,.35],[Infinity,.37]],
    },
    std: {single:16100, mfj:32200, mfs:16100, hoh:24150},
    addl65: {single:2050, hoh:2050, mfj:1650, mfs:1650},
    cg: {single:[49450,545500], mfj:[98900,613700], mfs:[49450,306850], hoh:[66200,579600]},
    ssBase:184500, mileage:0.725, salt:{cap:40400, phase:505000},
    ctc:2200, ctcRef:1700, ira:7500, hsa:{self:4400, family:8750},
    charityNonItem:{single:1000, hoh:1000, mfs:1000, mfj:2000}, charityFloor:0.005, qbiMin:true,
    qbiThreshold:{single:201775, hoh:201775, mfs:201775, mfj:403550},
    due:['2026-04-15','2026-06-15','2026-09-15','2027-01-15'], fileBy:'April 15, 2027'
  }
};
const YEARS = [2025, 2026];
const FILING = {single:'Single', mfj:'Married filing jointly', mfs:'Married filing separately', hoh:'Head of household'};

// ───────────────────────── Categories ─────────────────────────
const BIZ_CATS = [
  {id:'sales', name:'Sales / gross receipts', line:'1', kind:'in'},
  {id:'returns', name:'Returns & refunds given', line:'2', kind:'out'},
  {id:'biz_other_inc', name:'Other business income', line:'6', kind:'in'},
  {id:'cogs', name:'Inventory / cost of goods sold', line:'4', kind:'out'},
  {id:'advertising', name:'Advertising & marketing', line:'8'},
  {id:'car_actual', name:'Car – gas, repairs, insurance (actual method)', line:'9'},
  {id:'parking', name:'Parking & tolls', line:'9'},
  {id:'commissions', name:'Commissions & platform fees', line:'10'},
  {id:'contract', name:'Contract labor (1099 workers)', line:'11'},
  {id:'equipment', name:'Equipment & computers (Sec. 179)', line:'13'},
  {id:'insurance', name:'Business insurance', line:'15'},
  {id:'interest', name:'Business loan / card interest', line:'16b'},
  {id:'legal', name:'Legal & professional (CPA, attorney)', line:'17'},
  {id:'office', name:'Office expense', line:'18'},
  {id:'rent_equip', name:'Rent – equipment', line:'20a'},
  {id:'rent_space', name:'Rent – office / storage', line:'20b'},
  {id:'repairs', name:'Repairs & maintenance', line:'21'},
  {id:'supplies', name:'Supplies & packaging', line:'22'},
  {id:'taxes_lic', name:'Taxes, licenses & permits', line:'23'},
  {id:'travel', name:'Travel (airfare, hotel)', line:'24a'},
  {id:'meals', name:'Business meals (50% deductible)', line:'24b'},
  {id:'utilities', name:'Utilities', line:'25'},
  {id:'wages', name:'Employee wages', line:'26'},
  {id:'software', name:'Software, apps & hosting', line:'27a'},
  {id:'phone', name:'Phone & internet', line:'27a'},
  {id:'education', name:'Training & education', line:'27a'},
  {id:'bank_fees', name:'Bank & payment processing fees', line:'27a'},
  {id:'shipping', name:'Shipping & postage', line:'27a'},
  {id:'dues', name:'Dues, memberships & subscriptions', line:'27a'},
  {id:'other_exp', name:'Other business expense', line:'27a'},
  {id:'owner_draw', name:'Owner draw / contribution (not a write-off)', nd:true},
  {id:'transfer', name:'Transfer (ignore)', nd:true},
  {id:'uncat', name:'Uncategorized', nd:true},
];
const PER_CATS = [
  {id:'paycheck', name:'Paycheck (enter W-2 totals on Tax Return)', kind:'in', nd:true, grp:'Income'},
  {id:'p_interest', name:'Interest income', kind:'in', tax:'interest', grp:'Income'},
  {id:'p_dividends', name:'Dividends', kind:'in', tax:'ordDiv', grp:'Income'},
  {id:'p_other_inc', name:'Other taxable income', kind:'in', tax:'otherIncome', grp:'Income'},
  {id:'p_nontax', name:'Gift / refund / non-taxable', kind:'in', nd:true, grp:'Income'},
  {id:'charity', name:'Charity – cash (sadaqah, zakat to a 501(c)(3))', ded:'charityCash', grp:'Tax-deductible'},
  {id:'charity_items', name:'Charity – donated goods', ded:'charityNon', grp:'Tax-deductible'},
  {id:'medical', name:'Medical & dental', ded:'medical', grp:'Tax-deductible'},
  {id:'mortgage_int', name:'Mortgage interest', ded:'mortgage', grp:'Tax-deductible'},
  {id:'property_tax', name:'Property tax', ded:'propTax', grp:'Tax-deductible'},
  {id:'state_tax', name:'State / local income tax paid', ded:'stateTaxPaid', grp:'Tax-deductible'},
  {id:'student_loan', name:'Student loan interest', ded:'studentLoan', grp:'Tax-deductible'},
  {id:'hsa', name:'HSA contribution (outside payroll)', ded:'hsa', grp:'Tax-deductible'},
  {id:'ira', name:'Traditional IRA contribution', ded:'ira', grp:'Tax-deductible'},
  {id:'sep', name:'SEP-IRA / Solo 401(k) contribution', ded:'sep', grp:'Tax-deductible'},
  {id:'se_health', name:'Self-employed health insurance', ded:'seHealth', grp:'Tax-deductible'},
  {id:'car_loan_int', name:'Car loan interest (new US-assembled car)', ded:'carLoanInt', grp:'Tax-deductible'},
  {id:'est_fed', name:'Federal estimated tax payment', pay:'fed', grp:'Tax payments'},
  {id:'est_state', name:'State estimated tax payment', pay:'state', grp:'Tax payments'},
  {id:'housing', name:'Rent / housing', grp:'Spending'},
  {id:'groceries', name:'Groceries', grp:'Spending'},
  {id:'dining', name:'Dining out', grp:'Spending'},
  {id:'transport', name:'Gas & transportation', grp:'Spending'},
  {id:'p_utilities', name:'Utilities', grp:'Spending'},
  {id:'p_phone', name:'Phone & internet', grp:'Spending'},
  {id:'p_insurance', name:'Insurance', grp:'Spending'},
  {id:'shopping', name:'Shopping & clothing', grp:'Spending'},
  {id:'entertainment', name:'Entertainment', grp:'Spending'},
  {id:'p_travel', name:'Travel', grp:'Spending'},
  {id:'family', name:'Kids & family', grp:'Spending'},
  {id:'gifts', name:'Gifts', grp:'Spending'},
  {id:'debt', name:'Loan & card payments', grp:'Spending'},
  {id:'p_other', name:'Other spending', grp:'Spending'},
  {id:'savings', name:'Savings / investing transfer', nd:true, grp:'Other'},
  {id:'transfer', name:'Transfer (ignore)', nd:true, grp:'Other'},
  {id:'uncat', name:'Uncategorized', nd:true, grp:'Other'},
];
const BIZC = Object.fromEntries(BIZ_CATS.map(c=>[c.id,c]));
const PERC = Object.fromEntries(PER_CATS.map(c=>[c.id,c]));
const BIZ_EXP_LINES = [
  ['8','Advertising',['advertising']],['9','Car and truck expenses',['car']],['10','Commissions and fees',['commissions']],
  ['11','Contract labor',['contract']],['13','Depreciation / Section 179',['equipment']],['15','Insurance (other than health)',['insurance']],
  ['16b','Interest (other)',['interest']],['17','Legal and professional services',['legal']],['18','Office expense',['office']],
  ['20a','Rent – vehicles, machinery, equipment',['rent_equip']],['20b','Rent – other business property',['rent_space']],
  ['21','Repairs and maintenance',['repairs']],['22','Supplies',['supplies']],['23','Taxes and licenses',['taxes_lic']],
  ['24a','Travel',['travel']],['24b','Deductible meals (50%)',['meals']],['25','Utilities',['utilities']],['26','Wages',['wages']],
  ['27a','Other expenses (Part V)',['software','phone','education','bank_fees','shipping','dues','other_exp']],
];

// ───────────────────────── Engine ─────────────────────────
function defaultProfile(){
  return { filing:'single', you65:false, spouse65:false, kids:0, otherDeps:0,
    w2:0, w2Fed:0, w2State:0, interest:0, ordDiv:0, qualDiv:0, ltcg:0, stcg:0, unemployment:0, otherIncome:0,
    tips:0, overtime:0, carLoanInt:0, hsa:0, hsaFamily:false, ira:0, studentLoan:0, seHealth:0, sep:0,
    mortgage:0, propTax:0, stateTaxPaid:0, medical:0, charityCash:0, charityNon:0, forceItemize:false,
    est:[0,0,0,0], priorTax:0, priorAGI:0, stateRate:0, localRate:0, stateEstPaid:0 };
}
const n0 = v => (isFinite(+v) ? +v : 0);
function bracketTax(ti, br){ let tax=0, prev=0; for(const [top,r] of br){ if(ti>prev) tax += (Math.min(ti,top)-prev)*r; if(ti<=top) break; prev=top; } return tax; }
function marginalRate(ti, br){ for(const [top,r] of br) if(ti<=top) return r; return .37; }
function taxWithPref(ti, pref, fs, R){
  const br = R.brackets[fs]; pref = Math.max(0, Math.min(pref, ti)); if(!pref) return bracketTax(ti, br);
  const ord = ti - pref, [z,f] = R.cg[fs];
  const at15 = Math.max(0, Math.min(ti,f) - Math.max(ord,z));
  const at20 = Math.max(0, ti - Math.max(ord,f));
  return Math.min(bracketTax(ord, br) + at15*.15 + at20*.20, bracketTax(ti, br));
}
function quarterOf(date, y){ const d=date.slice(5); if(d<='04-15') return 0; if(d<='06-15') return 1; if(d<='09-15') return 2; return 3; }

/** books: {businesses:[...], tx:[...], miles:[...]}  profile: per-year inputs  opts: {noBiz, scale} */
function computeTax(y, profile, books, opts={}){
  const R = RULES[y] || RULES[2026]; const P = Object.assign(defaultProfile(), profile||{}); const fs = P.filing;
  const warn = [];
  const scale = opts.scale || 1;
  // Businesses
  const biz = {};
  for(const b of (books.businesses||[])) biz[b.id] = {b, sums:{}, miles:0};
  const fromBooks = {}; const addFB=(k,v)=>fromBooks[k]=(fromBooks[k]||0)+v;
  const estFedQ=[0,0,0,0]; let estState=0;
  for(const t of books.tx||[]){
    if(!t.date || !t.date.startsWith(String(y))) continue;
    const amt = n0(t.amount);
    if(t.book==='personal'){
      const c = PERC[t.cat]; if(!c) continue;
      if(c.ded) addFB(c.ded, t.dir==='out'? amt : -amt);
      if(c.tax) addFB(c.tax, t.dir==='in'? amt : -amt);
      if(c.pay==='fed' && t.dir==='out') estFedQ[quarterOf(t.date,y)] += amt;
      if(c.pay==='state' && t.dir==='out') estState += amt;
    } else {
      const B = biz[t.book]; const c = BIZC[t.cat]; if(!B || !c || c.nd) continue;
      const p = c.kind==='in' ? 1 : Math.max(0, Math.min(100, t.pct==null?100:n0(t.pct)))/100;
      const v = amt*p; const signed = c.kind==='in' ? (t.dir==='in'?v:-v) : (t.dir==='out'?v:-v);
      B.sums[c.id] = (B.sums[c.id]||0) + signed*scale;
    }
  }
  for(const m of books.miles||[]){ if(m.date && m.date.startsWith(String(y)) && biz[m.biz]) biz[m.biz].miles += n0(m.miles)*scale; }
  const bizOut = [];
  let seNet = 0;
  if(!opts.noBiz) for(const id in biz){
    const B = biz[id], s = B.sums, g = k => s[k]||0;
    const gross = g('sales'); const returns = g('returns'); const l3 = gross - returns; const cogs = g('cogs');
    const l5 = l3 - cogs; const l6 = g('biz_other_inc'); const l7 = l5 + l6;
    const standard = (B.b.vehicle||'standard') === 'standard';
    const mileageDed = standard ? B.miles*R.mileage : 0;
    if(standard && g('car_actual')>0) warn.push(`${B.b.name}: you use the standard mileage rate, so ${fmt(g('car_actual'))} of gas/repairs/insurance is not deducted (it's already built into the mileage rate).`);
    if(!standard && B.miles>0) warn.push(`${B.b.name}: set to actual car expenses, so logged miles aren't deducted. Switch to standard mileage under Businesses if that's better.`);
    const lines = {};
    for(const [ln,label,cats] of BIZ_EXP_LINES){
      let v = 0;
      for(const c of cats){
        if(c==='car') v += (standard ? mileageDed : g('car_actual')) + g('parking');
        else if(c==='meals') v += g('meals')*0.5;
        else v += g(c);
      }
      lines[ln] = v;
    }
    const l28 = Object.values(lines).reduce((a,b)=>a+b,0);
    const l29 = l7 - l28;
    const sq = Math.min(300, Math.max(0, n0(B.b.sqft)));
    const homeOffice = Math.min(sq*5, Math.max(0, l29));
    const l31 = l29 - homeOffice;
    seNet += l31;
    bizOut.push({id, name:B.b.name, gross, returns, l3, cogs, l5, l6, l7, lines, l28, l29, homeOffice, sqft:sq, l31, miles:B.miles, mileageDed, standard, other:{software:g('software'),phone:g('phone'),education:g('education'),bank_fees:g('bank_fees'),shipping:g('shipping'),dues:g('dues'),other_exp:g('other_exp')}});
  }
  const F = k => n0(P[k]) + (fromBooks[k]||0);
  // Self-employment tax (Schedule SE)
  const seEarnRaw = seNet > 0 ? seNet*0.9235 : 0;
  const seEarn = seEarnRaw >= 400 ? seEarnRaw : 0;
  const w2 = n0(P.w2);
  const ssTax = 0.124*Math.min(seEarn, Math.max(0, R.ssBase - w2));
  const medTax = 0.029*seEarn;
  const seTax = ssTax + medTax; const halfSE = seTax/2;
  const amTh = {single:200000, hoh:200000, mfj:250000, mfs:125000}[fs];
  const addlMed = 0.009*Math.max(0, w2-amTh) + 0.009*Math.max(0, seEarn - Math.max(0, amTh - w2));
  const addlMedWithheld = 0.009*Math.max(0, w2-200000);
  // Income
  const interest = F('interest'); const ordDiv = F('ordDiv'); const qualDiv = Math.min(n0(P.qualDiv), ordDiv);
  const capNet = n0(P.ltcg) + n0(P.stcg);
  const capLine = capNet < 0 ? Math.max(capNet, fs==='mfs' ? -1500 : -3000) : capNet;
  const unemployment = n0(P.unemployment); const other = F('otherIncome');
  const sched1Income = seNet + unemployment + other;
  const totalIncome = w2 + interest + ordDiv + capLine + sched1Income;
  // Adjustments (Schedule 1 Part II)
  const sepLimit = Math.max(0, seNet - halfSE)*0.20;
  const sepIn = F('sep'); const sep = Math.min(sepIn, sepLimit);
  if(sepIn > sepLimit + 1) warn.push(`SEP/Solo 401(k): only ${fmt(sepLimit)} of ${fmt(sepIn)} counted (≈20% of net self-employment earnings for a SEP). A Solo 401(k) can allow more — confirm with your plan.`);
  const seHealthIn = F('seHealth'); const seHealth = Math.min(seHealthIn, Math.max(0, seNet - halfSE - sep));
  if(seHealthIn > seHealth + 1) warn.push('Self-employed health insurance is limited to your net business profit.');
  const hsaLim = P.hsaFamily ? R.hsa.family : R.hsa.self; const hsa = Math.min(F('hsa'), hsaLim);
  const ira = Math.min(F('ira'), R.ira);
  const studentLoan = Math.min(F('studentLoan'), 2500);
  const adjustments = halfSE + seHealth + sep + hsa + ira + studentLoan;
  const agi = totalIncome - adjustments;
  // Deductions
  const n65 = (P.you65?1:0) + ((fs==='mfj'||fs==='mfs') && P.spouse65 ? 1 : 0);
  const standardDed = R.std[fs] + n65*R.addl65[fs];
  const medicalIn = F('medical'); const medical = Math.max(0, medicalIn - 0.075*Math.max(0,agi));
  const saltRaw = n0(P.w2State) + F('stateTaxPaid') + estState + n0(P.stateEstPaid) + F('propTax');
  const half = fs==='mfs';
  const saltCap = Math.max(half?5000:10000, (half?R.salt.cap/2:R.salt.cap) - 0.30*Math.max(0, agi - (half?R.salt.phase/2:R.salt.phase)));
  const salt = Math.min(saltRaw, saltCap);
  const mortgage = F('mortgage');
  const charityCash = F('charityCash'), charityNon = F('charityNon');
  const charityItem = Math.max(0, charityCash + charityNon - R.charityFloor*Math.max(0,agi));
  const itemized = medical + salt + mortgage + charityItem;
  const itemize = P.forceItemize || itemized > standardDed;
  const deduction = itemize ? itemized : standardDed;
  const nonItemCharity = (!itemize && R.charityNonItem) ? Math.min(charityCash, R.charityNonItem[fs]) : 0;
  // Schedule 1-A (OBBBA 2025–2028)
  const joint = fs==='mfj';
  const s1a = {tips:0, overtime:0, carLoan:0, senior:0};
  if(fs!=='mfs'){
    const th = joint?300000:150000;
    s1a.tips = Math.max(0, Math.min(n0(P.tips), 25000) - 100*Math.max(0,agi-th)/1000);
    s1a.overtime = Math.max(0, Math.min(n0(P.overtime), joint?25000:12500) - 100*Math.max(0,agi-th)/1000);
    const sTh = joint?150000:75000;
    s1a.senior = Math.max(0, n65*6000 - 0.06*Math.max(0, agi-sTh));
  } else if(n0(P.tips)||n0(P.overtime)) warn.push('Tips and overtime deductions require filing jointly if married.');
  s1a.carLoan = Math.max(0, Math.min(F('carLoanInt'), 10000) - 200*Math.max(0, agi-(joint?200000:100000))/1000);
  const sched1A = s1a.tips + s1a.overtime + s1a.carLoan + s1a.senior;
  const taxableBeforeQBI = Math.max(0, agi - deduction - sched1A - nonItemCharity);
  // QBI (Form 8995)
  const pref = qualDiv + Math.max(0, Math.min(n0(P.ltcg), capNet));
  const qbiBase = Math.max(0, seNet - halfSE - seHealth - sep);
  const qbiLimit = 0.20*Math.max(0, taxableBeforeQBI - pref);
  let qbi = Math.min(0.20*qbiBase, qbiLimit);
  if(R.qbiMin && qbiBase >= 1000) qbi = Math.min(Math.max(qbi, 400), Math.max(qbiLimit, 0));
  if(qbiBase>0 && taxableBeforeQBI > R.qbiThreshold[fs]) warn.push(`Taxable income is above the QBI threshold (${fmt(R.qbiThreshold[fs])}). If your business is a "specified service" (consulting, health, law, etc.) or has few wages/assets, the 20% QBI deduction may be smaller — this estimate assumes the full amount.`);
  const taxable = Math.max(0, taxableBeforeQBI - qbi);
  const incomeTax = taxWithPref(taxable, pref, fs, R);
  // Credits
  const kids = Math.max(0, Math.floor(n0(P.kids))), od = Math.max(0, Math.floor(n0(P.otherDeps)));
  const ctcMax = kids*R.ctc + od*500;
  const ctcRed = 50*Math.ceil(Math.max(0, agi - (joint?400000:200000))/1000);
  const ctcTotal = Math.max(0, ctcMax - ctcRed);
  const ctcNonref = Math.min(ctcTotal, incomeTax);
  const earned = Math.max(0, w2 + seNet - halfSE);
  const actc = Math.max(0, Math.min(ctcTotal - ctcNonref, kids*R.ctcRef, 0.15*Math.max(0, earned-2500)));
  const taxAfterCredits = incomeTax - ctcNonref;
  const otherTaxes = seTax + addlMed;
  const totalTax = taxAfterCredits + otherTaxes;
  if(agi > (joint?250000:200000) && (interest+ordDiv+Math.max(0,capNet))>0) warn.push('You may owe the 3.8% Net Investment Income Tax on investment income — not included here.');
  // Payments
  const estManual = (P.est||[]).map(n0);
  const estQ = [0,1,2,3].map(i => (estManual[i]||0) + estFedQ[i]);
  const estTotal = estQ.reduce((a,b)=>a+b,0);
  const payments = n0(P.w2Fed) + estTotal + actc + addlMedWithheld;
  const balance = payments - totalTax; // + refund, − owe
  // Estimated tax planning
  const priorTax = n0(P.priorTax);
  const safePrior = priorTax>0 ? priorTax*((n0(P.priorAGI) > (half?75000:150000)) ? 1.10 : 1.00) : Infinity;
  const requiredAnnual = Math.min(0.90*totalTax, safePrior);
  const needFromEst = Math.max(0, requiredAnnual - n0(P.w2Fed) - addlMedWithheld);
  // State (rough flat estimate)
  const stateTax = Math.max(0,agi)*(n0(P.stateRate)+n0(P.localRate))/100;
  const statePaid = n0(P.w2State) + estState + n0(P.stateEstPaid);
  return { y, R, P, fs, warn, biz:bizOut, fromBooks, seNet, seEarn, ssTax, medTax, seTax, halfSE, addlMed, addlMedWithheld,
    interest, ordDiv, qualDiv, capNet, capLine, unemployment, other, sched1Income, totalIncome,
    sep, seHealth, hsa, ira, studentLoan, adjustments, agi, standardDed, n65, medicalIn, medical, saltRaw, saltCap, salt, mortgage,
    charityCash, charityNon, charityItem, itemized, itemize, deduction, nonItemCharity, s1a, sched1A, taxableBeforeQBI,
    pref, qbiBase, qbi, taxable, incomeTax, ctcMax, ctcTotal, ctcNonref, actc, taxAfterCredits, otherTaxes, totalTax,
    estQ, estFedQ, estTotal, estState, payments, balance, requiredAnnual, needFromEst, priorTax,
    marginal: marginalRate(taxable, R.brackets[fs]), effective: totalIncome>0 ? totalTax/totalIncome : 0,
    stateTax, statePaid, kids, od };
}
export function fmt(n){ n = Math.round(n||0); return (n<0?'−':'') + '$' + Math.abs(n).toLocaleString('en-US'); }

export { RULES, YEARS, FILING, BIZ_CATS, PER_CATS, BIZC, PERC, BIZ_EXP_LINES, defaultProfile, n0, bracketTax, marginalRate, taxWithPref, quarterOf, computeTax };
