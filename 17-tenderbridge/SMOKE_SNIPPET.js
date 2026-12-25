// Paste into the `tests` object in tests/smoke.html (after `async opspilot() { ... },`).
// Uses the page's own helpers: frame, click, sleep, log, errs.
    async tenderbridge() {
      const w = await frame('../17-tenderbridge/'); await sleep(900);
      const d = w.document, q = sel => d.querySelector(sel), btn = re => [...d.querySelectorAll('#main button')].find(b => re.test(b.textContent));
      const st = () => w.__tb.state;
      // first visit: a welcome offers "Set up my company", the sample sits underneath
      const welcome = !!d.querySelector('#dlg-welcome [data-w=own]'); const wd = d.getElementById('dlg-welcome'); if (wd && wd.open) wd.close();
      const needs = d.querySelectorAll('.need').length;
      const pump = st().tenders.find(t => /Submersible/.test(t.title));
      const amc = st().tenders.find(t => /AMC/.test(t.title));
      const why = d.querySelectorAll('.need .why').length, timeline = d.querySelectorAll('.tl li').length;
      // overview: readiness checklist with a count of what is left
      w.__tb.go('tender', { id: pump.id, tab: 'overview' }); await sleep(200);
      const checks = d.querySelectorAll('.rc').length, left = (q('.ready-sum') || {}).textContent || '';
      // corrigendum: diff shown, EMD task reopened, then marked as read
      w.__tb.go('tender', { id: pump.id, tab: 'changes' }); await sleep(200);
      const diff = [...d.querySelectorAll('#main ins')].map(e => e.textContent).join(' | ');
      const reopened = pump.tasks.find(k => k.reqKey === 'emd').status;
      click(q('[data-act=ack]')); await sleep(200);
      const acked = !!pump.amendments[0].acknowledged;
      // eligibility: expired ISO / BIS block
      w.__tb.go('tender', { id: pump.id, tab: 'eligibility' }); await sleep(200);
      const expiredShown = d.querySelectorAll('.res.expired').length;
      // requirements: source clause beside each, confirm the clear ones
      w.__tb.go('tender', { id: amc.id, tab: 'requirements' }); await sleep(200);
      const cites = d.querySelectorAll('.req .src').length, injection = !!q('.flag-bad');
      const before = amc.requirements.filter(r => r.status === 'confirmed').length;
      click(q('[data-act=confirm-high]')); await sleep(200);
      const confirmed = amc.requirements.filter(r => r.status === 'confirmed').length - before;
      // pre-bid queries: the unclear clauses become a drafted query table; an unpriced bid offers no "Approve ₹0"
      const pqRows = w.TBCore.prebidRows(st(), amc.id), prebid = !!q('[data-act=csv-prebid]') && pqRows.length >= 2 && pqRows.some(r => /similar work/.test(r['Query / clarification sought']));
      w.__tb.go('tender', { id: amc.id, tab: 'pricing' }); await sleep(200);
      const noZeroApprove = !q('[data-act=price-approve]') && !q('[data-act=price-phone]');
      // pricing: verbal price blocks approval
      w.__tb.go('tender', { id: pump.id, tab: 'pricing' }); await sleep(200);
      const noApprove = !q('[data-act=price-approve]') && /verbal/i.test(q('#main').textContent);
      const staleFlag = /covers an older amount/.test(q('#main').textContent), ldLine = /Late delivery, worst case/.test(q('#main').textContent);
      // consultant: only the shared tender, no pricing tab, no money
      const sel = d.getElementById('as-user'); sel.value = st().users.find(u => u.role === 'consultant').id; sel.dispatchEvent(new w.Event('change')); await sleep(250);
      w.__tb.go('tenders'); await sleep(150);
      const consultantCards = d.querySelectorAll('#main .tcard').length;
      const moneyHidden = q('#nav [data-v=money]').classList.contains('hidden');
      sel.value = 'U-1'; sel.dispatchEvent(new w.Event('change')); await sleep(200);
      // find tenders: the pasted sample list, best matches first; pricing has the BOQ rates; results show L1 history; settings hold the data tools
      w.__tb.go('find'); await sleep(200);
      const leads = d.querySelectorAll('#main .lead').length, strong = d.querySelectorAll('#main .lead .match.strong').length;
      w.__tb.go('tender', { id: pump.id, tab: 'pricing' }); await sleep(200);
      const boq = /Price schedule \(BOQ\)/.test(q('#main').textContent) && !!q('[data-act=csv-boq]');
      w.__tb.go('insights'); await sleep(200);
      const l1 = /Our quote against/.test(q('#main').textContent) && /Sample Valve Traders/.test(q('#main').textContent);
      w.__tb.go('team'); await sleep(200);
      const dataTools = !!q('[data-cmd=backup]') && !!q('[data-cmd=start-own]');
      // money: one aging strip, the biggest blocker, the MSME 45-day note
      w.__tb.go('money'); await sleep(200);
      const segs = d.querySelectorAll('#main .aging-seg').length, blocker = /Biggest blocker/.test(q('#main').textContent), msme = /MSMED Act 2006/.test(q('#main').textContent);
      const deposits = /Deposits with buyers/.test(q('#main').textContent) && /Refund due/.test(q('#main').textContent), interest = /Interest owed/.test(q('#main').textContent);
      const ok = welcome && leads >= 5 && strong >= 2 && boq && l1 && dataTools && needs >= 8 && why >= 8 && timeline >= 3 && checks >= 6 && /left before you can submit/.test(left) && /1,20,000/.test(diff) && reopened === 'In progress' && acked && expiredShown >= 2 && cites >= 5 && injection && confirmed >= 1 && prebid && noZeroApprove && noApprove && staleFlag && ldLine && consultantCards === 1 && moneyHidden && segs >= 1 && blocker && msme && deposits && interest;
      log('tenderbridge', ok, `needs-you ${needs} (why ${why}); next 30 days ${timeline}; readiness ${checks} "${left.slice(0, 50)}"; diff has new EMD ${/1,20,000/.test(diff)}; EMD task ${reopened}; ack ${acked}; expired shown ${expiredShown}; cited reqs ${cites}; injection flagged ${injection}; confirmed ${confirmed}; pre-bid table ${pqRows.length} rows ${prebid}; no approve on unpriced ${noZeroApprove}; approve blocked by verbal ${noApprove}; stale approval ${staleFlag}; LD line ${ldLine}; consultant sees ${consultantCards}; money hidden ${moneyHidden}; aging segments ${segs}; blocker ${blocker}; MSME ${msme}; deposits ${deposits}; interest ${interest}; welcome ${welcome}; leads ${leads} (strong ${strong}); BOQ ${boq}; L1 history ${l1}; data tools ${dataTools}`); errs(w, 'tenderbridge');
    },
