// TenderBridge core: clause extraction, eligibility with expiry, corrigendum diff, pricing, payments, consultant access.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../17-tenderbridge/core.js');
const SEED = require('../../17-tenderbridge/seed.js');

const T = new Date('2027-01-04T10:00:00+05:30');
const X = SEED.texts(T.getTime());

function world() {
  C.setClock(() => T);
  const s = C.blank();
  s.company.name = 'Sample Pumps';
  s.users = [{ id: 'O', name: 'Owner', role: 'owner' }, { id: 'B', name: 'Bid Manager', role: 'bid_manager' }, { id: 'F', name: 'Finance', role: 'finance' }, { id: 'OP', name: 'Ops', role: 'operations' }];
  s.userId = 'O';
  return s;
}
const as = (s, id, fn) => { const prev = s.userId; s.userId = id; try { return fn(); } finally { s.userId = prev; } };
const byKey = (list, k) => list.find(r => r.key === k);
const code = fn => { try { fn(); } catch (e) { return e.code; } return 'NO_ERROR'; };

/** A company that meets the sample pump tender, with one expired certificate. */
function eligibleCompany(s) {
  const tc = C.addVaultDoc(s, { type: 'turnover_cert', title: 'CA certificate', expires: '' });
  ['2023-24', '2024-25', '2025-26'].forEach((fy, i) => C.addTurnover(s, { fy, amount: 25000000 + i * 1000000, docId: tc.id }));
  const wo = C.addVaultDoc(s, { type: 'experience', title: 'Completion cert' });
  C.addExperience(s, { title: 'Pump sets A', buyer: 'Sample Board A', value: 5000000, docId: wo.id });
  C.addExperience(s, { title: 'Pump sets B', buyer: 'Sample Board B', value: 4500000, docId: wo.id });
  C.addVaultDoc(s, { type: 'gst', title: 'GST' }); C.addVaultDoc(s, { type: 'pan', title: 'PAN' });
  C.addVaultDoc(s, { type: 'bis', title: 'BIS licence', expires: '2027-12-31' });
  return C.addVaultDoc(s, { type: 'iso_9001', title: 'ISO 9001', issued: '2024-01-01', expires: '2027-01-01' }); // expired 3 days before T
}

test('clause extraction reads key terms with page, section and confidence', () => {
  const ex = C.extractRequirements(X.PUMPS_V1);
  const r = k => byKey(ex.requirements, k);
  assert.equal(r('emd').value, 150000);
  assert.equal(r('turnover_min').value.amount, 20000000);
  assert.equal(r('turnover_min').value.average, true);
  assert.equal(r('experience_min').value.count, 2);
  assert.equal(r('experience_min').value.amount, 4000000);
  assert.ok(r('experience_min').ambiguous, '"similar" is flagged as unclear');
  assert.match(r('bid_due').value, /T15:00$/);
  assert.equal(r('delivery_period').value, 60);
  assert.ok(r('iso_9001') && r('iso_9001').docType === 'iso_9001');
  for (const q of ex.requirements) {
    assert.ok(q.clause.length > 5, q.key + ' has its source clause');
    assert.ok(q.page >= 1, q.key + ' has a page');
    assert.ok(q.conf > 0 && q.conf <= 1, q.key + ' has a confidence');
  }
  assert.equal(r('emd').page, 1); assert.match(r('emd').section, /^3\.1/);
  assert.equal(ex.flags.length, 0);
});

test('Indian amounts and dates parse; ambiguous day-month dates get lower confidence', () => {
  assert.equal(C.parseAmount('Rs. 40 lakh'), 4000000);
  assert.equal(C.parseAmount('₹1,20,000'), 120000);
  assert.equal(C.parseAmount('INR 2.5 crore'), 25000000);
  assert.equal(C.parseDate('15-01-2027').iso, '2027-01-15');
  assert.ok(C.parseDate('05-01-2027').conf < C.parseDate('15-01-2027').conf);
  assert.equal(C.parseDate('5 Jan 2027').iso, '2027-01-05');
});

test('instruction-like text in a tender is flagged, never followed', () => {
  const ex = C.extractRequirements(X.AMC);
  assert.ok(ex.flags.length >= 1);
  const tv = byKey(ex.requirements, 'turnover_min');
  assert.ok(tv.ambiguous, 'turnover without "average" needs review');
  assert.ok(byKey(ex.requirements, 'penalty_ld').risk, 'high LD is a risk');
});

test('expired certificate blocks eligibility and cannot be attached; renewal unblocks', () => {
  const s = world(); const iso = eligibleCompany(s);
  const t = C.createTender(s, { title: 'Pumps', buyer: 'Sample Board', channel: 'portal', text: X.PUMPS_V1 });
  t.requirements.forEach(r => { if (r.ambiguous) C.reviewRequirement(s, t.id, r.id, { action: 'confirm', ambiguousResolved: 'Buyer clarified in writing' }); });
  let el = C.eligibility(s, t.id);
  const item = el.items.find(i => i.key === 'iso_9001');
  assert.equal(item.result, 'expired');
  assert.equal(el.level, 'warn'); assert.match(el.verdict, /expired/);
  C.decide(s, t.id, { choice: 'bid', rationale: 'Core product' });
  const k = t.tasks.find(x => x.reqKey === 'iso_9001');
  assert.equal(code(() => C.attachEvidence(s, t.id, k.id, iso.id)), 'EXPIRED');
  assert.equal(k.evidence.length, 0);
  C.renewVaultDoc(s, iso.id, { issued: '2027-01-02', expires: '2030-01-01' });
  el = C.eligibility(s, t.id);
  assert.equal(el.items.find(i => i.key === 'iso_9001').result, 'meets');
  C.attachEvidence(s, t.id, k.id, iso.id);
  assert.equal(k.evidence[0].v, 2);
  assert.equal(C.vdoc(s, iso.id).versions.length, 2, 'old version kept');
});

test('a hard disqualifier needs the owner and a reason to bid anyway', () => {
  const s = world(); eligibleCompany(s);
  s.company.turnover = [{ fy: '2023-24', amount: 1e7 }, { fy: '2024-25', amount: 1e7 }, { fy: '2025-26', amount: 1e7 }];
  const t = C.createTender(s, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 });
  assert.equal(C.eligibility(s, t.id).hard, 1);
  assert.equal(as(s, 'B', () => code(() => C.decide(s, t.id, { choice: 'bid', rationale: 'x' }))), 'BLOCKED');
  assert.equal(code(() => C.decide(s, t.id, { choice: 'bid', rationale: 'x' })), 'BLOCKED');
  C.decide(s, t.id, { choice: 'bid', rationale: 'Partner bid', override: 'Consortium partner covers turnover' });
  assert.equal(t.stage, 'Bidding');
  assert.equal(C.nextAction(s, t).risk, 'high');
});

test('corrigendum diff: changed EMD and deadline reopen tasks, keep the original version, add new forms', () => {
  const s = world(); eligibleCompany(s);
  const t = C.createTender(s, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 });
  const v1 = t.versions[0];
  C.decide(s, t.id, { choice: 'bid', rationale: 'Core product' });
  const emdTask = t.tasks.find(k => k.reqKey === 'emd');
  C.moveTask(s, t.id, emdTask.id, 'In progress'); C.moveTask(s, t.id, emdTask.id, 'Review required');
  as(s, 'B', () => C.moveTask(s, t.id, emdTask.id, 'Approved'));
  assert.equal(emdTask.status, 'Approved');
  const before = t.deadline;
  C.addVersion(s, t.id, { fileName: 'corrigendum.pdf', text: X.PUMPS_V2, kind: 'corrigendum' });
  const a = t.amendments[0];
  const ch = k => a.changes.find(c => c.key === k);
  assert.equal(ch('emd').type, 'changed'); assert.equal(ch('emd').old, '₹1,50,000'); assert.equal(ch('emd').new, '₹1,20,000');
  assert.equal(ch('bid_due').type, 'changed');
  assert.ok(a.changes.some(c => c.type === 'added' && /annexure_iv/.test(c.key)));
  assert.ok(a.reopened.includes(emdTask.id));
  assert.equal(emdTask.status, 'In progress');
  assert.match(emdTask.title, /1,20,000/);
  assert.notEqual(t.deadline, before);
  assert.ok(t.tasks.some(k => /annexure_iv/.test(k.reqKey)), 'task added for the new form');
  assert.equal(t.versions[0], v1); assert.ok(Object.isFrozen(v1));
  assert.equal(code(() => C.addVersion(s, t.id, { text: X.PUMPS_V2 })), 'DUPLICATE');
  assert.equal(C.readiness(s, t.id).items.find(i => i.label === 'Every corrigendum read').ok, false);
  C.acknowledgeAmendment(s, t.id, 2);
  assert.equal(C.readiness(s, t.id).items.find(i => i.label === 'Every corrigendum read').ok, true);
});

test('human correction keeps the extracted value beside it', () => {
  const s = world();
  const t = C.createTender(s, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 });
  const r = byKey(t.requirements, 'emd');
  C.reviewRequirement(s, t.id, r.id, { action: 'correct', display: '₹1,60,000', value: 160000, note: 'typo in clause' });
  assert.equal(r.status, 'corrected'); assert.equal(r.original.value, 150000); assert.equal(r.value, 160000);
  assert.equal(code(() => C.reviewRequirement(s, t.id, r.id, { action: 'remove' })), 'INVALID', 'removal needs a reason');
});

test('pricing maths: EMD bank guarantee cost, margin, GST, sensitivity', () => {
  const p = { lines: [{ qty: 10, unitCost: 1000, basis: 'written' }], freight: 500, otherCosts: 500, gstPct: 18, marginPct: 10, emdMode: 'bg', emdAmount: 100000, bgCommissionPct: 2, interestPct: 10, emdMonths: 6 };
  const sh = C.priceSheet(p);
  assert.equal(sh.material, 10000);
  assert.equal(sh.emdCost, 1000); // 100000 * 2% * 6/12
  assert.equal(sh.cost, 12000);
  assert.equal(sh.priceEx, 13200);
  assert.equal(sh.gst, 2376);
  assert.equal(sh.quote, 15576);
  assert.equal(sh.scenarios[3].priceEx, 12000, 'break-even = cost');
  assert.ok(sh.scenarios[1].marginPct < sh.scenarios[0].marginPct);
  assert.equal(C.priceSheet(Object.assign({}, p, { emdMode: 'online' })).emdCost, 5000);
  assert.equal(C.priceSheet(Object.assign({}, p, { emdMode: 'exempt' })).emdCost, 0);
});

test('verbal quotes and phone approvals stay unverified; large quotes need the owner', () => {
  const s = world();
  const t = C.createTender(s, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 });
  C.addPriceLine(s, t.id, { item: 'Pump', qty: 40, unitCost: 70000, basis: 'written' });
  const cable = C.addPriceLine(s, t.id, { item: 'Cable', qty: 40, unitCost: 5000, basis: 'verbal', supplier: 'Sample Cables' });
  assert.match(cable.followUp, /in writing/);
  assert.equal(code(() => C.approvePricing(s, t.id, { channel: 'in_app' })), 'BLOCKED');
  C.confirmQuote(s, t.id, cable.id, { unitCost: 5200, ref: 'Email Q-1' });
  const phone = as(s, 'B', () => C.approvePricing(s, t.id, { channel: 'phone', approverName: 'Owner' }));
  assert.equal(phone.formal, false); assert.equal(t.pricing.approval, null);
  assert.equal(C.approvalNeeds(s, t), 'owner');
  assert.equal(as(s, 'B', () => code(() => C.approvePricing(s, t.id, { channel: 'in_app' }))), 'FORBIDDEN');
  const ok = C.approvePricing(s, t.id, { channel: 'in_app' });
  assert.equal(ok.formal, true);
  C.setPricing(s, t.id, { marginPct: 15 });
  assert.equal(t.pricing.approval, null, 'a change after approval clears it');
});

test('a failed portal upload is recorded as failed, never submitted', () => {
  const s = world();
  const t = C.createTender(s, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 });
  C.decide(s, t.id, { choice: 'no_bid', rationale: 'test' }); t.stage = 'Bidding';
  const a = C.recordSubmission(s, t.id, { status: 'failed', error: 'DSC not detected' });
  assert.equal(a.status, 'failed'); assert.equal(t.stage, 'Bidding');
  assert.equal(code(() => C.recordSubmission(s, t.id, { status: 'success', portalRef: 'X1' })), 'BLOCKED', 'not ready');
  assert.equal(code(() => C.recordSubmission(s, t.id, { status: 'success' })), 'INVALID', 'no reference');
  assert.ok(C.needsYou(s).some(n => /upload failed/.test(n.title)));
});

test('partial and UPI payments reconcile with TDS; aging buckets', () => {
  const s = world();
  const c = C.createContract(s, { number: 'PO-1', value: 1180000, title: 'Sample order', buyer: 'Sample Board' });
  const inv = as(s, 'F', () => C.addInvoice(s, c.id, { number: 'INV-1', date: '2026-11-01', amount: 118000, channel: 'email', creditDays: 30 }));
  assert.equal(inv.due, '2026-12-01');
  assert.equal(as(s, 'F', () => code(() => C.addPayment(s, c.id, inv.id, { amount: 1000, mode: 'NEFT' }))), 'INVALID', 'UTR required');
  as(s, 'F', () => C.addPayment(s, c.id, inv.id, { amount: 60000, mode: 'NEFT', utr: 'UTR1', tds: 2000 }));
  as(s, 'F', () => C.addPayment(s, c.id, inv.id, { amount: 6000, mode: 'UPI', utr: 'UPI1' }));
  let st = C.invoiceState(inv);
  assert.equal(st.paid, 66000); assert.equal(st.deducted, 2000); assert.equal(st.balance, 50000);
  assert.match(st.status, /Part paid, overdue/); assert.equal(st.overdueDays, 34);
  assert.equal(as(s, 'F', () => code(() => C.addPayment(s, c.id, inv.id, { amount: 60000, mode: 'NEFT', utr: 'U' }))), 'INVALID', 'over balance refused');
  const inv2 = as(s, 'F', () => C.addInvoice(s, c.id, { number: 'INV-2', date: '2026-12-20', amount: 10000, channel: 'portal', creditDays: 30 }));
  const ag = C.aging(s);
  assert.equal(ag.buckets['31-60 days'], 50000);
  assert.equal(ag.buckets['Not yet due'], 10000);
  assert.equal(ag.total, 60000);
  as(s, 'F', () => C.closeShort(s, c.id, inv.id, 'LD deducted'));
  st = C.invoiceState(inv); assert.equal(st.status, 'Short paid (disputed)');
  assert.equal(C.aging(s).total, 10000);
  assert.equal(as(s, 'OP', () => code(() => C.addPayment(s, c.id, inv2.id, { amount: 10, mode: 'UPI', utr: 'u' }))), 'FORBIDDEN');
});

test('verbal acceptance is unverified; change requests move the contract only when approved', () => {
  const s = world();
  const c = C.createContract(s, { number: 'PO-2', value: 100000, title: 'Sample', end: '2027-02-01' });
  const d = C.addDelivery(s, c.id, { qty: 5, dispatched: '2027-01-02', transportDoc: 'LR 1' });
  assert.equal(code(() => C.setAcceptance(s, c.id, d.id, { status: 'verbal' })), 'INVALID');
  C.setAcceptance(s, c.id, d.id, { status: 'verbal', who: 'Site engineer' });
  assert.match(d.followUp, /written acceptance/);
  const ch = as(s, 'OP', () => C.raiseChange(s, c.id, { description: 'Two more units', via: 'phone', participants: 'Buyer', valueChange: 20000, daysChange: 10 }));
  assert.equal(c.value, 100000);
  assert.equal(as(s, 'OP', () => code(() => C.decideChange(s, c.id, ch.id, true))), 'FORBIDDEN');
  C.decideChange(s, c.id, ch.id, true);
  assert.equal(c.value, 120000); assert.equal(c.end, '2027-02-11');
});

test('consultant sees only shared tenders; revocation is immediate and the audit stays', () => {
  const s = world();
  const t1 = C.createTender(s, { title: 'Shared', channel: 'portal', text: X.PUMPS_V1 });
  const t2 = C.createTender(s, { title: 'Private', channel: 'email', text: X.AMC });
  const k = C.addUser(s, { name: 'Sample Consultant', role: 'consultant' });
  C.shareTender(s, k.id, t1.id);
  assert.equal(C.canSeeTender(s, t1.id, k.id), true);
  assert.equal(C.canSeeTender(s, t2.id, k.id), false);
  const r1 = byKey(t1.requirements, 'gst'), r2 = t2.requirements[0];
  as(s, k.id, () => C.reviewRequirement(s, t1.id, r1.id, { action: 'confirm' }));
  assert.equal(as(s, k.id, () => code(() => C.reviewRequirement(s, t2.id, r2.id, { action: 'confirm' }))), 'FORBIDDEN');
  assert.equal(as(s, k.id, () => code(() => C.addPriceLine(s, t1.id, { item: 'x', qty: 1, unitCost: 1 }))), 'FORBIDDEN');
  C.decide(s, t1.id, { choice: 'bid', rationale: 'ok', override: 'Partner covers experience' });
  const task = t1.tasks[0]; C.assignTask(s, t1.id, task.id, { ownerId: k.id });
  const auditBefore = s.audit.filter(a => a.user === 'Sample Consultant').length;
  C.revokeUser(s, k.id, 'Engagement ended');
  assert.equal(C.can(s, 'req.edit', k.id), false);
  assert.equal(C.canSeeTender(s, t1.id, k.id), false);
  assert.equal(as(s, k.id, () => code(() => C.reviewRequirement(s, t1.id, r1.id, { action: 'confirm' }))), 'REVOKED');
  assert.equal(task.ownerId, t1.ownerId, 'tasks go back to the tender owner');
  assert.equal(s.audit.filter(a => a.user === 'Sample Consultant').length, auditBefore, 'their history is kept');
  assert.ok(Object.isFrozen(s.audit[0]));
  assert.equal(code(() => C.revokeUser(s, 'O')), 'BLOCKED', 'last owner cannot be removed');
});

test('task review gate: evidence first, a second person approves', () => {
  const s = world(); eligibleCompany(s);
  const t = C.createTender(s, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 });
  C.decide(s, t.id, { choice: 'bid', rationale: 'ok' });
  const k = t.tasks.find(x => x.reqKey === 'gst');
  C.moveTask(s, t.id, k.id, 'In progress');
  assert.equal(code(() => C.moveTask(s, t.id, k.id, 'Review required')), 'BLOCKED');
  C.attachEvidence(s, t.id, k.id, s.vault.find(d => d.type === 'gst').id);
  C.moveTask(s, t.id, k.id, 'Review required');
  assert.equal(code(() => C.moveTask(s, t.id, k.id, 'Approved')), 'BLOCKED', 'not by the same person');
  assert.equal(as(s, 'F', () => code(() => C.moveTask(s, t.id, k.id, 'Approved'))), 'FORBIDDEN');
  as(s, 'B', () => C.moveTask(s, t.id, k.id, 'Approved'));
  assert.equal(k.status, 'Approved');
  assert.equal(code(() => C.moveTask(s, t.id, k.id, 'Complete')), 'BAD_MOVE');
});

test('readiness checklist: green / amber / red items, what is left, tasks done vs approved', () => {
  const s = world(); eligibleCompany(s);
  const t = C.createTender(s, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 });
  let r = C.readinessChecklist(s, t.id);
  const item = k => r.items.find(i => i.key === k);
  assert.equal(item('tasks').state, 'bad', 'no decision yet');
  assert.equal(item('eligibility').state, 'bad', 'expired ISO is a gap');
  assert.match(item('eligibility').detail, /ISO 9001.*expired/);
  assert.equal(item('requirements').state === 'ok', false);
  assert.match(item('requirements').detail, /^\d+ of \d+ checked/);
  C.decide(s, t.id, { choice: 'bid', rationale: 'Core product' });
  const gst = t.tasks.find(k => k.reqKey === 'gst');
  C.moveTask(s, t.id, gst.id, 'In progress'); C.attachEvidence(s, t.id, gst.id, s.vault.find(d => d.type === 'gst').id); C.moveTask(s, t.id, gst.id, 'Review required');
  r = C.readinessChecklist(s, t.id);
  assert.equal(r.tasks.done, 1); assert.equal(r.tasks.approved, 0, 'done and approved are counted apart');
  assert.match(item('tasks').detail, /1 of \d+ done, 0 approved/);
  assert.match(item('tasks').next, /Review the 1 task/);
  assert.equal(r.left, r.items.filter(i => i.state !== 'ok').length);
  assert.match(r.summary, new RegExp('^' + r.left + ' things left before you can submit, ' + r.daysLeft + ' days to the deadline'));
  r.items.forEach(i => { assert.ok(['ok', 'warn', 'bad'].includes(i.state)); if (i.state !== 'ok') assert.ok(i.next, i.key + ' says what to do next'); });
});

test('stale approval: a phone approval for an older amount does not cover the new quote', () => {
  const s = world();
  const t = C.createTender(s, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 });
  C.addPriceLine(s, t.id, { item: 'Pump', qty: 40, unitCost: 38500, basis: 'written' });
  assert.equal(C.approvalStatus(t).state, 'none');
  as(s, 'F', () => C.approvePricing(s, t.id, { channel: 'phone', approverName: 'Owner' }));
  let ap = C.approvalStatus(t);
  assert.equal(ap.state, 'informal'); assert.equal(ap.stale, false);
  C.addPriceLine(s, t.id, { item: 'Cable', qty: 40, unitCost: 6800, basis: 'written' });
  ap = C.approvalStatus(t);
  assert.equal(ap.state, 'stale'); assert.equal(ap.stale, true);
  assert.equal(ap.diff, ap.quote - ap.approved); assert.ok(ap.diff > 0);
  assert.match(ap.text, /does not cover the new amount/);
  assert.equal(C.readinessChecklist(s, t.id).items.find(i => i.key === 'approval').state, 'bad');
  C.approvePricing(s, t.id, { channel: 'in_app' });
  assert.equal(C.approvalStatus(t).state, 'formal');
});

test('late-delivery penalty worst case and margin left; EMD mismatch and MSE exemption noted', () => {
  const s = world(); C.addVaultDoc(s, { type: 'udyam', title: 'Udyam (small)' }); s.company.udyam = 'UDYAM-XX-00-0000000';
  const t = C.createTender(s, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 });
  C.addPriceLine(s, t.id, { item: 'Pump', qty: 10, unitCost: 100000, basis: 'written' });
  C.setPricing(s, t.id, { marginPct: 5, gstPct: 18, emdAmount: 100000, emdMode: 'bg', freight: 0, otherCosts: 0 });
  const sheet = C.priceSheet(t.pricing), ld = C.ldRisk(t, sheet);
  assert.equal(ld.capPct, 10); assert.equal(ld.ratePct, 0.5); assert.equal(ld.per, 'week');
  assert.equal(ld.worst, Math.round(sheet.quote * 0.10));
  assert.equal(ld.marginLeft, sheet.marginAmt - ld.worst);
  assert.ok(ld.marginLeft < 0, '5% markup cannot absorb a 10% penalty');
  assert.equal(ld.weeksToCap, 20);
  assert.equal(ld.weeksToWipe, Math.floor(sheet.marginAmt / Math.round(sheet.quote * 0.005)));
  const rk = C.pricingRisks(s, t);
  assert.equal(rk.emd.tenderEmd, 150000); assert.equal(rk.emd.mismatch, true); assert.equal(rk.emd.exemptLikely, true);
  assert.match(rk.emd.note, /1,50,000/); assert.match(rk.emd.note, /exempt/);
  assert.equal(rk.pbg.pct, 5); assert.equal(rk.pbg.amount, Math.round(sheet.quote * 0.05)); assert.equal(rk.pbg.months, 2 + 24);
  assert.match(rk.sensitivity, /If costs rise 10%/);
  assert.equal(C.ldRisk(C.createTender(s, { title: 'Lights', channel: 'portal', text: X.LIGHTS }), null), null, 'no LD clause, no LD risk');
});

test('MSME 45-day rule: only with a valid Udyam; clock from written or deemed acceptance', () => {
  const s = world();
  const c = C.createContract(s, { number: 'PO-9', value: 300000, title: 'Sample', buyer: 'Sample Board' });
  const d1 = C.addDelivery(s, c.id, { qty: 5, dispatched: '2026-10-20', transportDoc: 'LR 1' });
  C.recordReceipt(s, c.id, d1.id, { received: '2026-10-22' });
  C.setClock(() => new Date('2026-10-25T10:00:00+05:30')); C.setAcceptance(s, c.id, d1.id, { status: 'certified', certificate: 'IC-1' }); C.setClock(() => T);
  const d2 = C.addDelivery(s, c.id, { qty: 5, dispatched: '2026-11-25', transportDoc: 'LR 2' });
  C.recordReceipt(s, c.id, d2.id, { received: '2026-11-28' });
  C.setAcceptance(s, c.id, d2.id, { status: 'verbal', who: 'Site engineer' });
  const d3 = C.addDelivery(s, c.id, { qty: 5, dispatched: '2026-12-30', transportDoc: 'LR 3' });
  C.recordReceipt(s, c.id, d3.id, { received: '2027-01-01' });
  const i1 = as(s, 'F', () => C.addInvoice(s, c.id, { number: 'A1', date: '2026-10-26', amount: 100000, channel: 'portal', creditDays: 60, deliveryIds: [d1.id] }));
  as(s, 'F', () => C.addInvoice(s, c.id, { number: 'A2', date: '2026-11-29', amount: 100000, channel: 'portal', deliveryIds: [d2.id] }));
  as(s, 'F', () => C.addInvoice(s, c.id, { number: 'A3', date: '2027-01-02', amount: 100000, channel: 'portal', deliveryIds: [d3.id] }));
  assert.equal(C.msmeStatus(s).applies, false, 'no Udyam, no note');
  s.company.udyam = 'UDYAM-XX-00-0000000'; C.addVaultDoc(s, { type: 'udyam', title: 'Udyam (micro)' });
  let ms = C.msmeStatus(s);
  assert.equal(ms.applies, true);
  const row = n => ms.rows.find(r => r.invoice === n);
  assert.equal(row('A1').start, '2026-10-25'); assert.equal(row('A1').written, true);
  assert.equal(row('A1').limit, '2026-12-09'); assert.equal(row('A1').past, true); assert.equal(row('A1').daysPast, 26);
  assert.equal(row('A2').start, '2026-11-28', 'verbal acceptance: clock from receipt (deemed)'); assert.equal(row('A2').written, false);
  assert.equal(row('A2').limit, '2027-01-12'); assert.equal(row('A2').past, false); assert.equal(row('A2').daysTo, 8);
  assert.equal(row('A3'), undefined, 'received 3 days ago: the buyer can still object, no clock yet');
  assert.deepEqual(ms.past.map(r => r.invoice), ['A1']);
  as(s, 'F', () => C.addPayment(s, c.id, i1.id, { amount: 100000, mode: 'NEFT', utr: 'U1' }));
  assert.equal(C.msmeStatus(s).rows.some(r => r.invoice === 'A1'), false, 'paid invoices drop out');
  s.company.udyam = 'UDYAM-XX-00-0000000 (medium)';
  assert.equal(C.msmeStatus(s).applies, false, 'medium enterprises are not covered');
});

test('aging strip keeps only buckets with money; biggest blocker prefers unverified acceptance', () => {
  const s = world();
  const c = C.createContract(s, { number: 'PO-7', value: 500000, title: 'Sample', buyer: 'Sample Board' });
  const d = C.addDelivery(s, c.id, { qty: 5, dispatched: '2026-11-01', transportDoc: 'LR 1' });
  C.recordReceipt(s, c.id, d.id, { received: '2026-11-03' }); C.setAcceptance(s, c.id, d.id, { status: 'verbal', who: 'Mr Sample, stores' });
  as(s, 'F', () => C.addInvoice(s, c.id, { number: 'B1', date: '2026-10-01', amount: 300000, channel: 'email', creditDays: 30 }));
  as(s, 'F', () => C.addInvoice(s, c.id, { number: 'B2', date: '2026-11-20', amount: 100000, channel: 'portal', creditDays: 30, deliveryIds: [d.id] }));
  as(s, 'F', () => C.addInvoice(s, c.id, { number: 'B3', date: '2027-01-01', amount: 100000, channel: 'portal', creditDays: 30 }));
  const st = C.agingStrip(s);
  assert.equal(st.total, 500000); assert.equal(st.overdue, 400000); assert.equal(st.count, 3);
  assert.deepEqual(st.segs.map(g => g.label), ['Not yet due', '1-30 days', '61-90 days']);
  assert.equal(st.segs.reduce((a, g) => a + g.pct, 0), 100);
  assert.ok(st.segs.every(g => g.amount > 0), 'no empty buckets');
  const bl = C.biggestBlocker(s);
  assert.equal(bl.invoice, 'B2', 'the verbally accepted one, even though B1 is bigger');
  assert.match(bl.title, /only verbal/); assert.match(bl.action, /Mr Sample, stores/);
});

test('insights: conversion between stages, value bid vs won, small-sample note, shared bar scale', () => {
  C.setClock(null);
  const s = SEED.build();
  const x = C.insights(s);
  assert.equal(x.funnel[0].pct, null);
  x.funnel.slice(1).forEach((f, i) => assert.equal(f.pct, Math.round(f.n / x.funnel[i].n * 100)));
  assert.equal(x.sample.submitted, 2); assert.equal(x.sample.enough, false); assert.match(x.sample.note, /2 submitted bids; too few/);
  assert.ok(x.values.won > 0 && x.values.bid >= x.values.won); assert.equal(x.values.wonPct, Math.round(x.values.won / x.values.bid * 100));
  const rows = C.barRows({ Unknown: 1 }, x.scale);
  assert.equal(rows[0].pct, 100, 'share within the card'); assert.equal(rows[0].width, 20, 'one of five tenders, not a full bar');
  assert.deepEqual(C.barRows({ a: 1, b: 3 }, 0).map(r => r.width), [100, 33]);
});

test('timeline, blocked-by-document, eligibility summary and contract header on the sample', () => {
  C.setClock(null);
  const s = SEED.build();
  const pump = s.tenders.find(t => /Submersible/.test(t.title));
  const tl = C.timeline(s, 30);
  assert.ok(tl.length >= 4);
  assert.deepEqual(tl.map(e => e.date), tl.map(e => e.date).slice().sort(), 'in date order');
  assert.ok(tl.every(e => e.days >= 0 && e.days <= 30));
  assert.ok(tl.some(e => e.kind === 'bid' && e.ref === pump.id));
  assert.match(C.eligibilitySummary(C.eligibility(s, pump.id)).text, /^4 rules met, 2 blocked by expired documents, 1 for information$/);
  const iso = s.vault.find(d => d.type === 'iso_9001');
  assert.equal(C.tendersBlockedByDoc(s, iso.id).length, 2, 'the pump bid and the AMC bid both need ISO 9001');
  const isoNeed = C.needsYou(s).find(n => n.ref === iso.id);
  assert.match(isoNeed.why, /^Blocks 2 live bids \(1 priced, worth ₹32\.9L\)\.$/);
  assert.ok(C.needsYou(s).every(n => n.why), 'every item says why it matters');
  const c = s.contracts[0], sm = C.contractSummary(s, c);
  assert.equal(sm.ordered, 60); assert.equal(sm.delivered, 60); assert.equal(sm.deliveredPct, 100); assert.equal(sm.accepted, 30);
  assert.equal(Math.round(sm.invoiced), Math.round(c.invoices.reduce((a, i) => a + i.amount, 0)));
  assert.equal(Math.round(sm.received + sm.deducted + sm.outstanding), Math.round(sm.invoiced));
  assert.equal(sm.pendingValue, 112000); assert.equal(sm.valueIfApproved, c.value + 112000);
  assert.equal(C.shortMoney(3289628), '₹32.9L'); assert.equal(C.shortMoney(25000000), '₹2.5 crore'); assert.equal(C.shortMoney(5000), '₹5,000');
});

test('sample company builds and its story is consistent', () => {
  C.setClock(null);
  const s = SEED.build();
  assert.equal(s.tenders.length, 5);
  assert.ok(s.company.name.includes('sample'));
  const pump = s.tenders.find(t => /Submersible/.test(t.title));
  assert.equal(pump.amendments.length, 1);
  assert.ok(C.insights(s).funnel[3].n >= 1);
  assert.ok(C.aging(s).total > 0);
  assert.ok(C.needsYou(s).length > 5);
  const rows = C.checklistRows(s, pump.id);
  assert.ok(rows.length > 10 && rows[0].clause);
  assert.match(C.toCsv(rows).split('\n')[0], /^requirement,value/);
});

/* ---------- research round: bid score, deposits, MSME interest, shipment link, order quantity, calendar ---------- */

test('bid score: six weighted checks, a hard rule caps the verdict, fit follows your products', () => {
  C.setClock(null);
  const s = SEED.build();
  const by = re => s.tenders.find(t => re.test(t.title));
  const pump = C.bidScore(s, by(/Submersible/).id), amc = C.bidScore(s, by(/AMC/).id), solar = C.bidScore(s, by(/Solar/).id);
  for (const b of [pump, amc, solar]) {
    assert.deepEqual(b.factors.map(f => f.key), ['eligibility', 'fit', 'time', 'margin', 'buyer', 'money']);
    assert.equal(b.factors.reduce((a, f) => a + f.max, 0), 100);
    assert.equal(b.score, b.factors.reduce((a, f) => a + f.points, 0));
    assert.ok(b.factors.every(f => f.points >= 0 && f.points <= f.max && f.note));
  }
  assert.equal(pump.factors.find(f => f.key === 'fit').points, 20); assert.match(pump.factors.find(f => f.key === 'fit').note, /Submersible pump sets/);
  assert.ok(amc.factors.find(f => f.key === 'fit').points < 20, 'an AMC names none of the products');
  assert.match(pump.factors.find(f => f.key === 'margin').note, /wipe it out/, 'LD worst case eats the margin');
  assert.equal(solar.band, 'bad'); assert.match(solar.label, /No bid, unless a partner/);
  assert.ok(pump.score > amc.score, 'the core-product tender scores above the unclear AMC');
});

test('bid score: buyer payment record from past invoices', () => {
  C.setClock(null);
  const s = SEED.build();
  const br = C.buyerRecord(s, 'sample smart city limited');
  assert.ok(br && br.invoices === 2 && br.avgLate > 0, 'case-insensitive match, both invoices late');
  assert.equal(C.buyerRecord(s, 'Never Seen Buyer'), null);
});

test('deposits: EMD refund due after a loss, held after a win, returned clears it; guarantees from the tender %', () => {
  C.setClock(null);
  const s = SEED.build();
  const d = C.deposits(s);
  const val = d.rows.find(r => r.kind === 'emd' && /Sluice/.test(r.title)), pan = d.rows.find(r => r.kind === 'emd' && /panels/.test(r.title));
  assert.equal(val.amount, 40000); assert.match(val.state, /^Refund due: bid lost 50 days ago$/); assert.equal(val.overdue, true);
  assert.match(pan.state, /Held until you give the performance guarantee/); assert.equal(pan.overdue, false);
  assert.equal(d.locked, 115000); assert.equal(d.refundDue, 40000);
  assert.ok(C.needsYou(s).some(n => /^EMD refund due: Sluice valves/.test(n.title) && n.tab === 'money'));
  assert.ok(!d.rows.some(r => /Solar/.test(r.title)), 'a no-bid never had an EMD');
  assert.equal(code(() => C.recordDepositReturn(s, { kind: 'emd', ref: val.ref, date: '' })), 'INVALID');
  s.userId = 'U-4'; assert.equal(code(() => C.recordDepositReturn(s, { kind: 'emd', ref: val.ref, date: C.today() })), 'FORBIDDEN', 'operations cannot touch money');
  s.userId = 'U-3'; C.recordDepositReturn(s, { kind: 'emd', ref: val.ref, date: C.today(), note: 'UTR 123' });
  const after = C.deposits(s);
  assert.equal(after.locked, 75000); assert.equal(after.refundDue, 0); assert.match(after.rows.find(r => r.ref === val.ref).state, /Returned on .* \(UTR 123\)/);
  assert.equal(code(() => C.recordDepositReturn(s, { kind: 'emd', ref: val.ref, date: C.today() })), 'DUPLICATE');
  assert.ok(!C.needsYou(s).some(n => /EMD refund due/.test(n.title)));
  assert.match(s.audit[s.audit.length - 1].action, /deposit\.emd_returned/);
  // a guarantee: 5% of the contract, released 60 days after the tender's 24-month warranty
  const w = world(); eligibleCompany(w);
  const t = C.createTender(w, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 }); t.stage = 'Won';
  const c = C.createContract(w, { tenderId: t.id, number: 'PO-1', value: 1000000, start: '2024-01-01', end: '2024-06-30' });
  const row = C.deposits(w).rows.find(r => r.kind === 'pbg');
  assert.equal(row.amount, 50000); assert.match(row.label, /5%/); assert.match(row.state, /^Release due since 2026-08-/);
  assert.equal(row.overdue, true, 'warranty plus 60 days ended before today');
  assert.ok(C.needsYou(w).some(n => /^Guarantee to release: PO-1/.test(n.title)));
  c.end = '2026-12-01'; assert.match(C.deposits(w).rows.find(r => r.kind === 'pbg').state, /^Held until about 2029-0/, 'still in warranty');
  c.end = '2024-06-30';
  C.recordDepositReturn(w, { kind: 'pbg', ref: c.id, date: '2027-01-03' });
  assert.equal(C.deposits(w).locked, 0);
});

test('MSME interest: three times the bank rate, compounded monthly, from the 45-day limit', () => {
  assert.equal(C.msmeInterest(100000, 0, 6.5), 0);
  assert.equal(C.msmeInterest(0, 40, 6.5), 0);
  const month = 365 / 12;
  assert.equal(C.msmeInterest(100000, month, 6), Math.round(100000 * 0.015), 'one month at 18% a year');
  assert.equal(C.msmeInterest(100000, month * 2, 6), Math.round(100000 * (1.015 * 1.015 - 1)), 'monthly rests compound');
  C.setClock(null);
  const s = SEED.build();
  const ms = C.msmeStatus(s);
  assert.equal(ms.bankRatePct, 5.5);
  assert.equal(ms.interest, ms.rows.reduce((a, r) => a + r.interest, 0));
  ms.rows.forEach(r => assert.equal(r.interest > 0, r.past));
  s.userId = 'U-3'; assert.equal(code(() => C.setBankRate(s, 7)), 'FORBIDDEN', 'only the owner changes settings');
  s.userId = 'U-1'; assert.equal(code(() => C.setBankRate(s, 0)), 'INVALID');
  C.setBankRate(s, 11);
  assert.ok(C.msmeStatus(s).interest > ms.interest);
});

test('invoices name their shipments; order quantity can be recorded later and a mismatch goes to the owner', () => {
  const s = world(); eligibleCompany(s);
  const t = C.createTender(s, { title: 'Pumps', channel: 'portal', text: X.PUMPS_V1 }); t.stage = 'Won';
  const scope = C.activeReqs(t).filter(r => r.key.startsWith('scope_')).reduce((a, r) => a + ((r.value && r.value.qty) || 0), 0);
  const c = C.createContract(s, { number: 'PO-2', value: 900000, title: 'Old order', buyer: 'Sample Board' });
  assert.equal(C.contractSummary(s, c).ordered, null);
  assert.equal(code(() => as(s, 'F', () => C.setOrderQty(s, c.id, { qty: 10 }))), 'FORBIDDEN');
  assert.equal(code(() => C.setOrderQty(s, c.id, { qty: 0 })), 'INVALID');
  C.setOrderQty(s, c.id, { qty: 40, note: 'PO page 1' });
  assert.equal(C.contractSummary(s, c).ordered, 40); assert.deepEqual(c.differences, [], 'no tender, nothing to compare');
  const c2 = C.createContract(s, { tenderId: t.id, number: 'PO-3', value: 900000 });
  c2.diffAck = { by: 'x', note: 'y' };
  C.setOrderQty(s, c2.id, { qty: scope + 5 });
  assert.equal(c2.differences.filter(d => /^Order quantity/.test(d)).length, 1); assert.equal(c2.diffAck, null, 'a new difference needs a fresh review');
  C.setOrderQty(s, c2.id, { qty: scope });
  assert.equal(c2.differences.some(d => /^Order quantity/.test(d)), false);
  const d1 = C.addDelivery(s, c.id, { qty: 5, dispatched: '2026-12-01', transportDoc: 'LR 9' });
  const i = as(s, 'F', () => C.addInvoice(s, c.id, { number: 'Z1', date: '2026-12-02', amount: 1000, channel: 'email', deliveryIds: [d1.id, 'D-none'] }));
  assert.deepEqual(i.deliveryIds, [d1.id], 'unknown shipments are dropped');
});

test('calendar export: valid VCALENDAR, all-day and timed events, escaped text, folded long lines', () => {
  C.setClock(() => T);
  const ics = C.toIcs([
    { date: '2027-01-10', time: '15:00', kind: 'bid', label: 'Bid deadline: Pumps, Board; v2', detail: 'Quote ₹32.9L', ref: 'T-1' },
    { date: '2027-01-12', time: '', kind: 'invoice', label: 'Invoice A1 due ' + 'x'.repeat(120), detail: '', ref: 'C-1' },
  ], 'Sample');
  const lines = ics.split('\r\n');
  assert.equal(lines[0], 'BEGIN:VCALENDAR'); assert.equal(lines[lines.length - 2], 'END:VCALENDAR'); assert.equal(lines[lines.length - 1], '');
  assert.equal(lines.filter(l => l === 'BEGIN:VEVENT').length, 2);
  assert.ok(lines.includes('DTSTART:20270110T150000')); assert.ok(lines.includes('DTSTART;VALUE=DATE:20270112')); assert.ok(lines.includes('DTEND;VALUE=DATE:20270113'));
  assert.ok(lines.includes('SUMMARY:Bid deadline: Pumps\\, Board\\; v2')); assert.ok(lines.includes('TRIGGER:-P2D'));
  assert.ok(lines.every(l => Buffer.byteLength(l, 'utf8') <= 75), 'every line within 75 bytes');
  assert.ok(lines.some(l => l.startsWith(' ')), 'the long summary is folded');
  assert.ok(lines.some(l => l.includes('₹')), 'rupee sign kept as UTF-8');
  C.setClock(null);
  const s = SEED.build();
  const all = C.toIcs(C.timeline(s, 90), s.company.name);
  assert.equal(all.split('BEGIN:VEVENT').length - 1, C.timeline(s, 90).length);
});

/* ---------- a new company, end to end, with no sample data ---------- */
const OWN_TENDER = `SAMPLE DISTRICT HOSPITAL (SAMPLE)
Supply of hospital beds, Ref SDH/BED/2027/04
1. Last date and time for submission of bids: 30-01-2027 15:00 hrs
2. EMD Rs. 25,000. MSEs registered on Udyam are exempt from EMD.
3. Average annual turnover in the last three financial years not less than Rs. 40 lakh.
4. Valid GST registration certificate to be submitted.
5. Supply of 50 Nos hospital beds.
6. Delivery within 60 days. Payment within 30 days.`;

test('a new company: start empty, set up, and take one of its own tenders from reading to payment', () => {
  C.setClock(() => T);
  assert.throws(() => C.startCompany({ name: ' ' }), /company name/);
  const s = C.startCompany({ name: 'Own Beds Pvt Ltd', city: 'Pune', owner: 'Meera', gstin: '27aaaaa0000a1z5', products: 'Hospital beds, Stretchers', states: 'Maharashtra', keywords: 'hospital bed' });
  assert.equal(s.users.length, 1); assert.equal(C.user(s).name, 'Meera'); assert.equal(s.company.gstin, '27AAAAA0000A1Z5');
  assert.equal(s.tenders.length, 0); assert.equal(s.company.sample, undefined, 'not the sample');
  assert.ok(s.library.length >= 5, 'starter answers');
  let st = C.setupSteps(s); assert.equal(st.done, 2); assert.equal(st.total, 6, 'profile and keywords done; documents, turnover, past work and a tender to go');
  const tc = C.addVaultDoc(s, { type: 'turnover_cert', title: 'CA certificate' });
  C.addVaultDoc(s, { type: 'gst', title: 'GST' }); C.addVaultDoc(s, { type: 'pan', title: 'PAN' });
  ['2023-24', '2024-25', '2025-26'].forEach(fy => C.addTurnover(s, { fy, amount: 6000000, docId: tc.id }));
  const t = C.createTender(s, { title: 'Hospital beds', buyer: 'Sample District Hospital', text: OWN_TENDER });
  assert.equal(t.deadline, '2027-01-30T15:00');
  assert.ok(C.bidScore(s, t.id).factors.find(f => f.key === 'fit').points >= 20, 'fits the products typed at setup');
  C.activeReqs(t).forEach(r => C.reviewRequirement(s, t.id, r.id, { action: 'confirm' }));
  C.decide(s, t.id, { choice: 'bid', rationale: 'Core product' });
  for (const k of t.tasks) {
    if (k.needsEvidence) C.attachEvidence(s, t.id, k.id, C.bestDoc(s, k.docType).id);
    if (k.status === 'Not started') C.moveTask(s, t.id, k.id, 'In progress');
    C.moveTask(s, t.id, k.id, 'Review required');
    C.moveTask(s, t.id, k.id, 'Approved'); // a one-person company can approve its own work
  }
  C.addPriceLine(s, t.id, { item: 'Hospital bed', qty: 50, unitCost: 12000, basis: 'written', supplier: 'Own works', unit: 'Nos' });
  C.setPricing(s, t.id, { emdMode: 'exempt' });
  C.approvePricing(s, t.id, { channel: 'in_app' });
  C.signOff(s, t.id, 'I confirm the declarations are true');
  assert.equal(C.readiness(s, t.id).ready, true);
  C.recordSubmission(s, t.id, { status: 'success', portalRef: 'ACK-1' });
  C.recordOutcome(s, t.id, { result: 'won', reason: 'L1', bidders: 'Other Beds Co - 7,20,000; Third Co 7,50,000' });
  const c = C.createContract(s, { tenderId: t.id, number: 'PO-1', value: C.priceSheet(t.pricing).quote, poQty: 50 });
  const d = C.addDelivery(s, c.id, { qty: 50, dispatched: '2027-01-02', transportDoc: 'LR 1' });
  const inv = C.addInvoice(s, c.id, { number: 'INV-1', date: '2027-01-03', amount: c.value, channel: 'email', deliveryIds: [d.id] });
  C.addPayment(s, c.id, inv.id, { amount: c.value, date: '2027-01-04', mode: 'NEFT', utr: 'UTR1' });
  assert.equal(C.invoiceState(inv).status, 'Paid');
  st = C.setupSteps(s); assert.equal(st.steps.find(x => x.key === 'tender').done, true);
  assert.equal(C.competitorStats(s)[0].name, 'Other Beds Co');
  assert.ok(s.audit.every(a => Object.isFrozen(a)));
});

test('deadline by hand: a tender whose text has no closing date can still be finished', () => {
  const s = world();
  const t = C.createTender(s, { title: 'No date', text: 'Supply of 10 Nos office chairs. EMD Rs. 5,000. Valid GST registration certificate to be submitted.' });
  assert.equal(t.deadline, '');
  assert.throws(() => C.setDeadline(s, t.id, { date: '' }), /closing date/);
  C.setDeadline(s, t.id, { date: '2027-01-20', time: '15:00', note: 'From the portal page' });
  assert.equal(t.deadline, '2027-01-20T15:00');
  const r = C.reqByKey(t, 'bid_due'); assert.equal(r.status, 'added'); assert.equal(r.method, 'person');
  C.setDeadline(s, t.id, { date: '2027-01-22' });
  assert.equal(t.deadline, '2027-01-22'); assert.equal(C.reqByKey(t, 'bid_due').status, 'corrected');
  C.updateTender(s, t.id, { title: 'Office chairs', buyer: 'Sample Office', ref: 'SO/1' });
  assert.equal(t.title, 'Office chairs'); assert.throws(() => C.updateTender(s, t.id, { title: '' }), /short name/);
  assert.equal(as(s, 'F', () => code(() => C.updateTender(s, t.id, { title: 'x' }))), 'FORBIDDEN');
});

const GEM_LIST = `BID NO: GEM/2026/B/6123456
Items: Submersible Pump Set 7.5 HP
Quantity: 25
Department Name And Address: Ministry of Jal Shakti, Sample Water Board, Madhya Pradesh
Start Date: 20-12-2026 10:00 AM
End Date: 08-01-2027 3:00 PM

BID NO: GEM/2026/B/6123999
Items: Office chairs, revolving
Quantity: 120
Department Name And Address: Sample University, Gujarat
Start Date: 21-12-2026 10:00 AM
End Date: 02-01-2027 1:00 PM

BID NO: GEM/2026/B/6124000
Items: Submersible pumps for borewells, solar
Department Name And Address: Sample Panchayat, Bihar
End Date: 03-01-2027 1:00 PM`;
const CPPP_LIST = 'S.No\te-Published Date\tClosing Date\tOpening Date\tTitle and Ref.No./Tender ID\tOrganisation Chain\n' +
  '1.\t24-Dec-2026 06:00 PM\t07-Jan-2027 03:00 PM\t08-Jan-2027 03:30 PM\t[Supply of sluice valves 150 mm][SHB/V/2027/02][2026_SHB_123456_1]\tSample Housing Board||Engineering Wing\n' +
  '2.\t23-Dec-2026 05:00 PM\t29-Dec-2026 03:00 PM\t30-Dec-2026 03:30 PM\t[Painting of office building][SPWD/12][2026_PWD_99_1]\tSample PWD';

test('find tenders: pasted GeM and CPPP lists and a CSV become rows; keywords, exclusions, states and dates rank them', () => {
  const s = world();
  const g = C.parseListings(GEM_LIST);
  assert.equal(g.length, 3);
  assert.deepEqual([g[0].ref, g[0].title, g[0].closing, g[0].state], ['GEM/2026/B/6123456', 'Submersible Pump Set 7.5 HP', '2027-01-08T15:00', 'Madhya Pradesh']);
  assert.match(g[0].buyer, /Sample Water Board/);
  const c = C.parseListings(CPPP_LIST);
  assert.equal(c.length, 2, 'the header row is not a tender');
  assert.deepEqual([c[0].title, c[0].ref, c[0].closing], ['Supply of sluice valves 150 mm', '2026_SHB_123456_1', '2027-01-07T15:00']);
  assert.match(c[0].buyer, /Sample Housing Board/);
  const csv = C.parseListings('title,buyer,closing date,value,state\n"Pump sets, 5 HP",Sample Board,15-01-2027,Rs. 12 lakh,Madhya Pradesh\nChairs,Sample Office,2027-01-09,50000,Delhi');
  assert.equal(csv.length, 2); assert.equal(csv[0].title, 'Pump sets, 5 HP'); assert.equal(csv[0].value, 1200000); assert.equal(csv[0].closing, '2027-01-15'); assert.equal(csv[1].value, 50000);
  assert.deepEqual(C.parseListings('   '), []);

  s.company.products = ['Submersible pump sets']; C.setWatch(s, { keywords: 'submersible pump, sluice valve', exclude: 'solar', states: 'Madhya Pradesh, Maharashtra' });
  const r = C.addLeads(s, GEM_LIST + '\n\n' + 'BID NO: GEM/2026/B/6123456\nItems: Submersible Pump Set 7.5 HP\nEnd Date: 08-01-2027 3:00 PM', 'GeM search');
  assert.equal(r.found, 4); assert.equal(r.added.length, 3); assert.equal(r.duplicates, 1, 'the same bid number is not added twice');
  const m = id => C.matchLead(s, s.leads.find(l => l.ref === id));
  assert.equal(m('GEM/2026/B/6123456').level, 'strong');
  assert.equal(m('GEM/2026/B/6123999').level, 'weak');
  assert.equal(m('GEM/2026/B/6124000').score, 0, 'excluded word'); assert.ok(m('GEM/2026/B/6124000').reasons.some(x => /exclude/.test(x)));
  const rows = C.leadRows(s, 'open'); assert.equal(rows[0].lead.ref, 'GEM/2026/B/6123456', 'best match first');
  assert.ok(C.needsYou(s).some(n => n.tab === 'find' && /match your words|matches your words/.test(n.title)));
  assert.throws(() => C.addLeads(s, 'hello'), /No tenders found/);
  // shortlist, dismiss (needs a reason), then track with the document
  const pumps = s.leads.find(l => l.ref === 'GEM/2026/B/6123456'), chairs = s.leads.find(l => l.ref === 'GEM/2026/B/6123999');
  C.setLeadStatus(s, pumps.id, 'shortlisted');
  assert.ok(C.needsYou(s).some(n => /Shortlisted tender closes in 4 days/.test(n.title)));
  assert.ok(C.timeline(s, 30).some(e => e.kind === 'lead'));
  assert.throws(() => C.setLeadStatus(s, chairs.id, 'dismissed', ''), /Say why/);
  C.setLeadStatus(s, chairs.id, 'dismissed', 'Not our product');
  const t = C.trackLead(s, pumps.id, { text: 'Supply of 25 Nos submersible pump sets 7.5 HP. Valid GST registration certificate to be submitted.' });
  assert.equal(t.ref, 'GEM/2026/B/6123456'); assert.equal(t.source.channel, 'gem');
  assert.equal(t.deadline, '2027-01-08T15:00', 'closing date taken from the listing when the document has none');
  assert.match(C.reqByKey(t, 'bid_due').clause, /portal listing/);
  assert.equal(pumps.status, 'tracked'); assert.equal(pumps.tenderId, t.id);
  assert.equal(as(s, 'F', () => code(() => C.addLeads(s, GEM_LIST))), 'FORBIDDEN');
});

test('answer library: starter texts filled from the profile, unknown fields left to fill, suggestions by topic', () => {
  const s = C.startCompany({ name: 'Own Co', city: 'Nagpur', owner: 'A', products: 'Valves' });
  const intro = s.library.find(a => a.title === 'Company introduction');
  const filled = C.fillAnswer(s, intro.text);
  assert.match(filled, /^Own Co is a company based in Nagpur\. We make and supply Valves/);
  assert.match(filled, /\[to fill: gstin\]/); assert.match(filled, /\[to fill: turnover avg\]/);
  const sug = C.suggestAnswers(s, 'After-sales service and warranty undertaking on letterhead');
  assert.equal(sug[0].title, 'After-sales service undertaking');
  assert.equal(C.suggestAnswers(s, 'MSE exemption from EMD (Udyam)')[0].title, 'MSE status and EMD exemption request');
  const a = C.addAnswer(s, { title: 'Bank details', tags: 'bank, account, ifsc', text: 'Account [number], IFSC [code]' });
  assert.throws(() => C.addAnswer(s, { title: 'x', text: '' }), /needs a name/);
  C.updateAnswer(s, a.id, { text: 'Account 123' }); assert.equal(a.text, 'Account 123');
  C.removeAnswer(s, a.id); assert.equal(s.library.some(x => x.id === a.id), false);
});

test('results: L1 history, competitors and the gap to our quote; bidders typed as free text', () => {
  assert.deepEqual(C.parseBidders('Sample Valve Traders - Rs. 11,90,000 L1\nOther Co: 12.5 lakh; Third 13,10,000'), [
    { name: 'Sample Valve Traders', price: 1190000, rank: 'L1' }, { name: 'Other Co', price: 1250000, rank: '' }, { name: 'Third', price: 1310000, rank: '' }]);
  const s = SEED.build(T.getTime());
  const hist = C.resultsHistory(s);
  const lost = hist.find(r => r.result === 'lost');
  assert.ok(lost.l1Price > 0 && lost.gapPct > 0, 'the sample loss records the L1 price');
  const comp = C.competitorStats(s);
  assert.ok(comp.length >= 2); assert.ok(comp.every(c => c.name !== s.company.name), 'we are not our own competitor');
  const pump = s.tenders.find(t => /Submersible/.test(t.title));
  const pb = C.priceBenchmark(s, pump.id);
  assert.deepEqual(pb.rows.map(r => r.title), ['Pump control panels - Sample Smart City'], 'similar by item (pump), not by words in the buyer name');
  assert.match(pb.text, /our quote was L1/);
  C.setClock(() => T); s.userId = 'U-2';
  const v2 = C.createTender(s, { title: 'Sluice valves 200 mm', buyer: 'Another Sample Board', text: X.VALVES.replace(/SHB/g, 'ASB') + ' ' });
  assert.match(C.priceBenchmark(s, v2.id).text, /L1 was on average 7\.5% below our quote/);
  C.setClock(null);
});

test('pricing: lines can be edited and removed, each line can carry its own GST rate, and the BOQ rates add up', () => {
  const s = world();
  const t = C.createTender(s, { title: 'Mixed GST', text: X.LIGHTS });
  const a = C.addPriceLine(s, t.id, { item: 'Pole', qty: 10, unitCost: 10000, basis: 'written', unit: 'Nos' });
  const b = C.addPriceLine(s, t.id, { item: 'Installation', qty: 1, unitCost: 20000, basis: 'estimate', gstPct: 12, unit: 'Job' });
  C.setPricing(s, t.id, { freight: 6000, marginPct: 10, gstPct: 18, emdMode: 'exempt' });
  const sh = C.priceSheet(t.pricing);
  assert.equal(sh.priceEx, Math.round((120000 + 6000) * 1.1));
  const gst = sh.priceEx * (100000 / 120000) * 0.18 + sh.priceEx * (20000 / 120000) * 0.12;
  assert.equal(sh.gst, Math.round(gst)); assert.equal(sh.mixedGst, true);
  const boq = C.boqRows(t.pricing);
  assert.equal(boq.length, 2); assert.equal(boq[1]['GST %'], 12); assert.equal(boq[0].Unit, 'Nos');
  const totalEx = boq.reduce((x, r) => x + r['Amount before GST'], 0);
  assert.ok(Math.abs(totalEx - sh.priceEx) <= 2, 'unit rates add up to the price before GST, within rounding');
  assert.throws(() => C.addPriceLine(s, t.id, { item: 'x', qty: 1, unitCost: 1, gstPct: 90 }), /between 0 and 40/);
  C.approvePricing(s, t.id, { channel: 'in_app' });
  C.updatePriceLine(s, t.id, a.id, { unitCost: 9500 });
  assert.equal(t.pricing.approval, null); assert.match(t.pricing.stale, /changed after approval/);
  C.removePriceLine(s, t.id, b.id);
  assert.equal(t.pricing.lines.length, 1); assert.equal(C.priceSheet(t.pricing).mixedGst, false);
  assert.equal(as(s, 'OP', () => code(() => C.removePriceLine(s, t.id, a.id))), 'FORBIDDEN');
});

test('old saved data is upgraded in place; settings are owner-only and checked', () => {
  const s = world(); delete s.watch; delete s.leads; delete s.library;
  C.upgrade(s); C.upgrade(s);
  assert.deepEqual(s.leads, []); assert.deepEqual(s.watch.keywords, []); assert.deepEqual(s.library, []);
  C.setPolicy(s, { ownerApprovalAbove: 1000000, deadlineWarnDays: 5 });
  assert.equal(s.policy.ownerApprovalAbove, 1000000); assert.equal(s.policy.deadlineWarnDays, 5);
  assert.throws(() => C.setPolicy(s, { expiringDays: 0 }), /between/);
  assert.equal(as(s, 'B', () => code(() => C.setPolicy(s, { expiringDays: 10 }))), 'FORBIDDEN');
});

test('saved answers are kept by the owner, bid manager and finance; operations and consultants only read them', () => {
  const s = world(); C.STARTER_ANSWERS.forEach(a => C.addAnswer(s, a));
  assert.equal(as(s, 'OP', () => code(() => C.addAnswer(s, { title: 'x', text: 'y' }))), 'FORBIDDEN');
  assert.equal(as(s, 'F', () => C.addAnswer(s, { title: 'Bank', text: 'IFSC [code]' })).title, 'Bank');
  assert.equal(C.suggestAnswers(s, 'Arrange EMD Rs 50,000 (MSEs exempt)')[0].title, 'MSE status and EMD exemption request');
  assert.deepEqual(C.suggestAnswers(s, 'Attach GST registration'), [], 'a weak overlap suggests nothing');
});
