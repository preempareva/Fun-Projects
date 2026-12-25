// MarketLens smoke block. Replace the whole `async marketlens() {...},` entry in tests/smoke.html (from
// "    async marketlens() {" up to the line before "    async tenderbridge() {") with the block below.
// It drives the real page on ?data=sample: Today, a thesis check, the trade planner, a SIMULATED order, the kill
// switch, a backtest with the out-of-sample check, the "no advice" answer, the day-trade steps (india-* skill ports)
// and, new, any-stock support: Markets, Ctrl+K (zomato finds ETERNAL), IRCTC (not in the SAMPLE set) on the stock
// page with its key levels, the entry -> exit/size/risk hand-off, the SIMULATED paper ticket and the three plan alerts.
    async marketlens() {
      // ?data=sample: deterministic SAMPLE prices, no network (the live /api path is checked by hand and by the api unit tests)
      const w = await frame('../16-marketlens/?data=sample'); await sleep(900);
      const d = w.document, q = sel => d.querySelector(sel), text = sel => (q(sel) || {}).textContent || '';
      const st = w.__ml.state;
      const sampleMode = w.__ml.mode === 'sample' && !!q('#mode-banner .mode.sample') && /SAMPLE DATA/.test(text('#mode-banner')) && !!q('#t-market');
      const kpis = d.querySelectorAll('#v-today .kpi').length, needs = d.querySelectorAll('#t-needs .need').length;
      const sampleLabel = /SAMPLE/.test(text('#data-line'));
      click(q('#nav [data-v=research]')); await sleep(200);
      const sel = $(w, 'r-sym'); sel.value = 'TCS'; sel.dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(200);
      const thesis = text('#r-thesis .status-pill');
      const snap = /Over 1 year TCS/.test(text('#r-perf')) && !!q('#r-check') && !!q('#r-range .range-mark') && d.querySelectorAll('#r-peers tbody tr').length >= 3 &&
        /typical week/.test(text('#r-risk .insight')) && /Beta \d\.\d\d/.test(text('#r-risk .insight'));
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
      // day-trade screens (ports of the india-* skills) on SAMPLE 5-minute bars
      w.__ml.go('scan'); await sleep(150); click(q('#sc-run')); await sleep(900);
      const scanRows = d.querySelectorAll('#sc-table tbody tr').length;
      w.__ml.go('entry', { sym: 'RELIANCE' }); await sleep(300);
      const entrySt = text('#en-out .stp'), orOk = /Opening range 9:15-9:30/.test(text('#en-out'));
      click(q('#en-plan')); await sleep(300);
      const riskChecks = d.querySelectorAll('#tr-risk .checks li').length, exitOk = /Stop|Refused/.test(text('#tr-exit')), sizeOk = !!q('#tr-size'), paperOff = q('#tr-paper').disabled;
      w.__ml.go('timemachine'); await sleep(300); click(q('#tm-run')); await sleep(2500);
      const tm1 = text('#tm-out .facts'); click(q('#tm-run')); await sleep(2500); const tm2 = text('#tm-out .facts');
      const tmOk = /Target first[\d.]+%/.test(tm1) && tm1 === tm2 && !!q('#tm-replay');
      w.__ml.go('news'); await sleep(200);
      const newsOk = d.querySelectorAll('#nw-ann .newslist li').length >= 1 && /SAMPLE/.test(text('#nw-ann')) && /need live data/.test(text('#nw-hl'));
      w.__ml.go('insiders'); await sleep(200);
      const insOk = !!q('#in-deals') && !!q('#in-pit') && /SAMPLE/.test(text('#in-pit'));
      const dayOk = scanRows === 15 && /^(TRIGGERED|WAITING|EXPIRED|FORMING|CLOSED|NOT-OPEN|NO-DATA)$/.test(entrySt) && orOk && riskChecks >= 5 && exitOk && sizeOk && paperOff && tmOk && newsOk && insOk;
      log('marketlens-daytrade', sampleMode && dayOk, `sample mode ${sampleMode}; scan rows ${scanRows}; entry ${entrySt} (OR ${orOk}); exit ${exitOk}, size ${sizeOk}, risk checks ${riskChecks}, paper button off in SAMPLE ${paperOff}; time machine same seed same odds ${tmOk} (${tm1.slice(0, 40)}); news ${newsOk}; insiders ${insOk}`);
      // any NSE stock, everywhere: markets, Ctrl+K, a stock NOT in the SAMPLE set, its levels, the day-trade hand-off and plan alerts
      w.__ml.go('markets'); await sleep(400);
      const mktOk = !!q('#idx-strip') && d.querySelectorAll('#sector-heat .tile').length >= 3 && /up/.test(text('#mk-breadth'));
      click(q('#cmdk-open')); await sleep(100);
      const ck = q('#cmdk-q'); ck.value = 'zomato'; ck.dispatchEvent(new w.Event('input', { bubbles: true })); await sleep(150);
      const cmdkOk = /ETERNAL/.test(text('#cmdk-list .cmdk-item')); q('#cmdk').close();
      const opened = await w.__ml.openSymbol('IRCTC', {}, 'research'); await sleep(300);
      const anyOk = opened === 'IRCTC' && /IRCTC/.test(text('#v-research')) && d.querySelectorAll('#r-levels .lv').length >= 7 && /CPR/.test(text('#r-levels'));
      w.__ml.go('entry'); await sleep(300);
      const enSym = (q('#en-sym') || {}).value, enOk = enSym === 'IRCTC' && !!q('#en-out .stp') && !!q('#dt-setup');
      click(q('#en-plan')); await sleep(300);
      const ticketOk = /SIMULATED ticket \(paper, no broker\): BUY \d+ IRCTC/.test(text('#tr-ticket'));
      click(q('#tr-alerts')); await sleep(200);
      const planAlerts = st.priceAlerts.filter(r => r.fromPlan && r.symbol === 'IRCTC').map(r => r.type).sort().join(',');
      w.__ml.go('alerts'); await sleep(200);
      const alertsOk = planAlerts === 'stop,target,time' && /IRCTC/.test(text('#al-table'));
      log('marketlens-anystock', mktOk && cmdkOk && anyOk && enOk && ticketOk && alertsOk, `markets ${mktOk}; Ctrl+K zomato -> ETERNAL ${cmdkOk}; IRCTC (not in SAMPLE) stock page + levels ${anyOk}; entry carries IRCTC ${enOk}; paper ticket ${ticketOk}; plan alerts ${planAlerts} shown ${alertsOk}`);
      const ok = kpis === 5 && needs >= 1 && sampleLabel && /Challenged|overdue|On track/.test(thesis) && snap && /\d+ shares/.test(shares) &&
        st.paper.orders.length === before + 2 && placed.status === 'filled' && placed.simulated === true && blocked.status === 'rejected' && /Kill switch/.test(blocked.reason) &&
        tested && /does not tell you to buy or sell/.test(ans);
      log('marketlens', ok, `kpis ${kpis}, needs ${needs}, sample label ${sampleLabel}; TCS thesis "${thesis}"; research snapshot ${snap}; plan "${shares}"; order ${placed.status}/${placed.simulated}; with kill switch ${blocked.status}; backtest+split ${tested}; ask "${ans.slice(0, 60)}"`); errs(w, 'marketlens');
    },
