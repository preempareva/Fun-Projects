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
