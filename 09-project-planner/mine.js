/*
 * My projects: Preem's own projects on one timeline, gathered from GitHub (Fun-Projects and Portfolio
 * commit dates), the portfolio site and Notion ("Study for Job", "CAT and GMAT").
 * Work projects are left out on purpose: personal and work stay separate.
 * `est: true` marks dates that are estimates; the title gets a "~" so they are easy to spot and fix.
 * status: done | doing | todo. Dates are YYYY-MM-DD.
 */
(function (root) {
  const MY_PROJECTS = {
    name: 'My projects',
    brief: 'Everything I have built, studied and shipped on one timeline. Dates come from GitHub commits, the portfolio and Notion; a "~" means the date is an estimate, so edit it if you remember better.',
    phases: [
      { name: 'College and research', items: [
        { title: 'B.Tech Computer Science, DJ Sanghvi College', start: '2022-08-01', end: '2026-05-29', status: 'done', est: true },
        { title: 'TRINITY fest, Vice Chairperson (5,000+ attendees)', start: '2025-01-06', end: '2025-02-28', status: 'done', est: true },
        { title: 'IEEE HSWTech-2025 paper: blockchain event ticketing', start: '2025-01-13', end: '2025-04-30', status: 'done', est: true },
      ] },
      { name: 'Analytics portfolio (Notion: Study for Job)', items: [
        { title: 'Enterprise Internal Audit & Risk Analytics (Power BI)', start: '2026-01-05', end: '2026-01-21', status: 'done', est: true },
        { title: 'Retail Revenue Insights Engine', start: '2026-01-05', end: '2026-01-21', status: 'done', est: true },
        { title: 'Zomato IPO social media sentiment and trends', start: '2026-01-05', end: '2026-01-21', status: 'done', est: true },
        { title: 'Workforce Efficiency & Productivity Dashboard', start: '2026-01-05', end: '2026-01-21', status: 'done', est: true },
        { title: 'Predictive Player Performance & Match Strategy', start: '2026-01-05', end: '2026-01-21', status: 'done', est: true },
      ] },
      { name: 'Learning and exams (Notion)', items: [
        { title: 'Study for Job: SQL, Python & Pandas, Power BI, Excel, APIs, Agile', start: '2026-01-19', end: '2026-02-04', status: 'done' },
        { title: 'CAT and GMAT prep', start: '2026-08-04', end: '2027-01-29', status: 'doing', est: true },
        { title: 'Learning R', start: '2026-10-30', end: '2027-01-29', status: 'doing', est: true },
      ] },
      { name: 'Portfolio and personal tools', items: [
        { title: 'Portfolio site (preempareva.vercel.app)', start: '2026-10-31', end: '2026-12-22', status: 'done' },
        { title: 'Preem OS, my daily dashboard', start: '2026-12-21', end: '2027-01-29', status: 'doing' },
        { title: 'Ferrari Pit Wall F1 strategy sim (weekly data refresh)', start: '2026-12-22', end: '2027-01-29', status: 'doing' },
      ] },
      { name: 'Fun Projects: apps', items: [
        { title: 'Tripper: ride navigator with handlebar pod', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'Media Sorter: sort photos, find duplicates', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'NotchPrompter: webcam teleprompter', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'Closetly: wardrobe and outfits', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'Bloom: 3D flowers and bouquets', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'Puff Tracker: offline habit counter', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'Chat Verdict: chat balance analysis', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'Freebuy: pretend shop with live prices', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'Project Planner (this app)', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'Footed: who pays the bill', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'Lyric Lab: song lyrics writer', start: '2026-12-18', end: '2026-12-24', status: 'done' },
        { title: 'Reel Lab: Instagram reel planner', start: '2026-12-22', end: '2026-12-24', status: 'done' },
      ] },
      { name: 'Fun Projects: full products', items: [
        { title: 'OpsPilot: operations app (prototype + real app)', start: '2026-12-22', end: '2026-12-24', status: 'done' },
        { title: 'MarketLens: stock research (prototype + real app)', start: '2026-12-24', end: '2026-12-24', status: 'done' },
        { title: 'TenderBridge: tenders for MSMEs (prototype + real app)', start: '2026-12-24', end: '2026-12-24', status: 'done' },
      ] },
    ],
  };
  if (typeof module !== 'undefined') module.exports = { MY_PROJECTS };
  root.MY_PROJECTS = MY_PROJECTS;
})(typeof window !== 'undefined' ? window : globalThis);
