// Paste this entry into the `tests` object in tests/smoke.html (after `async opspilot() {...},`).
// It drives the real MarketLens page: Today, a thesis check, trade planner, a SIMULATED order,
// the kill switch, a backtest with the out-of-sample check, and the "no advice" answer.
    async marketlens() {
      const w = await frame('../16-marketlens/'); await sleep(900);
      const d = w.document, q = sel => d.querySelector(sel), text = sel => (q(sel) || {}).textContent || '';
      const st = w.__ml.state;
      const kpis = d.querySelectorAll('#v-today .kpi').length, needs = d.querySelectorAll('#t-needs .need').length;
      const sampleLabel = /SAMPLE/.test(text('#data-line'));
      click(q('#nav [data-v=research]')); await sleep(200);
      const sel = $(w, 'r-sym'); sel.value = 'TCS'; sel.dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(200);
      const thesis = text('#r-thesis .status-pill');
      const snap = /Over 1 year TCS/.test(text('#r-perf')) && !!q('#r-check') && !!q('#r-range .range-mark') && d.querySelectorAll('#r-peers tbody tr').length >= 3;
      click(q('#nav [data-v=plan]')); await sleep(200);
      const shares = text('#pl-out .big');
      click(q('#nav [data-v=paper]')); await sleep(200);
      const before = st.paper.orders.length;
      $(w, 'tk-qty').value = 5; click($(w, 'tk-go')); await sleep(200);
      const placed = st.paper.orders.at(-1);
      st.settings.risk.killSwitch = true; w.__ml.go('paper'); await sleep(150);
      $(w, 'tk-qty').value = 5; click($(w, 'tk-go')); await sleep(200);
      const blocked = st.paper.orders.at(-1);
      st.settings.risk.killSwitch = false;
      click(q('#nav [data-v=lab]')); await sleep(200);
      click(q('[data-st="ST-2"]')); await sleep(200);
      click($(w, 'st-run')); await sleep(400);
      const v1 = st.strategies.find(x => x.id === 'ST-2').versions.at(-1);
      click($(w, 'st-split')); await sleep(400);
      const tested = !!(v1.results && v1.results.metrics && v1.results.split);
      click(q('#nav [data-v=ask]')); await sleep(150); click(q('[data-q="Should I buy TCS?"]')); await sleep(200);
      const ans = text('#answers .answer');
      const ok = kpis === 5 && needs >= 1 && sampleLabel && /Challenged|overdue|On track/.test(thesis) && snap && /\d+ shares/.test(shares) &&
        st.paper.orders.length === before + 2 && placed.status === 'filled' && placed.simulated === true && blocked.status === 'rejected' && /Kill switch/.test(blocked.reason) &&
        tested && /does not tell you to buy or sell/.test(ans);
      log('marketlens', ok, `kpis ${kpis}, needs ${needs}, sample label ${sampleLabel}; TCS thesis "${thesis}"; research snapshot ${snap}; plan "${shares}"; order ${placed.status}/${placed.simulated}; with kill switch ${blocked.status}; backtest+split ${tested}; ask "${ans.slice(0, 60)}"`); errs(w, 'marketlens');
    },
