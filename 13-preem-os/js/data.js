/* Preem's own data, published with the site so it matches the Claude artifact; js/data.example.js is the stand-in for a fresh clone.
   Sources: resume, Notion (synced 2026-12-21) and the Apple Music Replay 2026 screenshot. */
window.PREEM_DATA = {
  ME: { name: 'Preem', role: 'Product Analyst · Media.net', goalDate: '2027-05-31', goalText: 'Visible abs, lean build' },
  NOTION: {
    synced: '2026-12-21',
    pages: [
      ['CAT and GMAT', 'Syllabus, formulas, exam patterns', 'https://app.notion.com/p/CAT-and-GMAT-3b28c03080948096a829d02f15564df6'],
      ['Media.net', 'Work projects, training, team', 'https://app.notion.com/p/Media-net-3068c030809480a4bff4d5d46b746965'],
      ['Study for Job', 'Interview and job prep', 'https://app.notion.com/p/Study-for-Job-2ed8c0308094805fbad3d0b871fd47c5'],
      ['RP Tech', 'Internship notes', 'https://app.notion.com/p/RP-Tech-3068c03080948070bcc3eaa9651452f6']
    ]
  },
  REPLAY: {
    year: 2026, minutes: 38026, url: 'https://music.apple.com/in/playlist/replay-2026/pl.rp-owNNTRVd9ak9',
    artists: ['The Weeknd', 'Travis Scott', 'Drake'],
    songs: [['DUMBO', 'Travis Scott'], ['No Pole', 'Don Toliver'], ['Ran To Atlanta', 'Drake, Future & Molly Santana']],
    albums: [['OCTANE', 'Don Toliver'], ["Don't Try This At Home", 'KR$NA & Seedhe Maut'], ['HABIBTI', 'Drake']]
  },
  // [name, group (Artists | Mood), tag, two gradient colours]. Tags Gym, Ride, Late night, Hindi get their own rows.
  PLAYLISTS: [
    ['XOTWOD', 'Artists', 'The Weeknd', '#2b2b2b,#b91c1c'], ['CactusJack', 'Artists', 'Travis Scott', '#7f1d1d,#ef4444'],
    ['TBSM', 'Artists', 'Desi hip-hop', '#1f2937,#6b7280'], ['MetrooooFuture', 'Artists', 'Metro Boomin & Future', '#3b0764,#a21caf'],
    ['OVO Drake', 'Artists', 'Drake', '#0c4a6e,#38bdf8'], ['DHH', 'Artists', 'Desi hip-hop', '#292524,#d6a54a'],
    ['Kalamkaar', 'Artists', 'KR$NA & co', '#1c1917,#a8a29e'], ['British', 'Artists', 'UK rap', '#be185d,#f59e0b'],
    ['OO PlayboyCarti', 'Artists', 'Playboi Carti', '#3f3f46,#e5e7eb'],
    ['TurnDatShiUp', 'Mood', 'Gym', '#7f1d1d,#f97316'], ['BreakDatShi', 'Mood', 'Gym', '#171717,#71717a'], ['Gods', 'Mood', 'Gym', '#991b1b,#fb7185'],
    ['Drop Dat Shi', 'Mood', 'Gym', '#0a0a0a,#525252'], ['Fun Type Shi', 'Mood', 'Chill', '#a8a29e,#57534e'], ['Ride Fast', 'Mood', 'Ride', '#1f2937,#9ca3af'],
    ['Rides @ 2am', 'Mood', 'Late night', '#0f0f0f,#d4d4d4'], ['HindiBrainRot', 'Mood', 'Hindi', '#334155,#cbd5e1'], ['Bollywood Bangers', 'Mood', 'Hindi', '#1e3a8a,#60a5fa'],
    ['777', 'Mood', 'Shared', '#1d4ed8,#0b1b4f'], ['Es Español', 'Mood', 'Latin', '#b91c1c,#fca5a5']
  ],
  // Concert ticklist, in the order Preem keeps it: [artist, seen, times seen, notes]
  BUCKET: [
    ['The Weeknd'], ['Drake'], ['21 Savage'], ['Don Toliver'], ['Central Cee'], ['Lil Baby'], ['Future'], ['Tyga'], ['Ariana'], ['Selena'],
    ['Justin'], ['Partynextdoor'], ['Tate Mcrae'], ['Sabrina Carpenter'], ['Ed sheeran'], ['Blackpink'], ['Katseye'], ['Doja cat'], ['Ice spice'],
    ['Raftaar'], ['Arijit'], ['Tsumiyoki'], ['Karan / Nanku'],
    ['Karan aujla', 1], ['Gunna', 1], ['Burna boy', 1], ['Metro Boomin', 1], ['Playboi Carti', 1], ['TRAVIS SCOTT', 1], ['NAV', 1], ['Chainsmokers', 1],
    ['Marshmello', 1], ['Og Shez', 1], ['Anuv Jain', 1], ['Nucleya', 1], ['Sunidhi chauhan', 1], ['King', 1], ['Karan kanchan', 1], ['Paradox', 1],
    ['Divine', 1], ['Chaar Diwari', 1], ['Kayan', 1], ['Jonita', 1], ['Dj Immortal', 1], ['Zaedan', 1], ['Asees Kaur', 1], ['Dishant', 1],
    ['Saleem Suleman', 1], ['Krispy', 1], ['Iqlipse nova', 1], ['Ashking', 1],
    ['Kr$na', 1, 2, ['Gshock event', 'Delhi w sm']],
    ['Seedhe Maut', 1, 4, ['Delhi w $', 'Lunchbreak Tour mumbai', 'Yt ff', 'College rivals', 'Rolling loud']]
  ],
  // Office holidays: ['YYYY-MM-DD', 'name']. Mon-Fri is an office day unless listed here or on leave.
  HOLIDAYS: [],
  // Projects loaded once, with fixed ids so two devices never duplicate them: [id, name, kind, status, note]
  SEED: [
    ['s_mc', 'Leadgen Mission Control', 'Work', 'Live', 'Daily monitor for leadgen: alerts, changes, experiments, offers, weekend watch. Notion Big 15.'],
    ['s_ab', 'Independent AB experiments', 'Work', 'Active', 'Own AB testing since Oct 30: create in console, monitor, read out. Notion Big 8.'],
    ['s_vid', 'VID lifetime patterns', 'Work', 'Active', 'Visitor lifetime and repeat-visit levers for linkout ranking. Notion Big 18.'],
    ['s_m2p', 'One Algo / RPLI match-to-post', 'Work', 'Active', 'HP waterfall and match-to-post backtest. Notion Big 19.'],
    ['s_tcs', 'Traffic Cohort Signatures', 'Work', 'Live', 'Device and app signatures per CID, traffic source and PID. Notion Big 16.'],
    ['s_pb', 'Conversion postback failures', 'Work', 'Live', 'MAX postback failure rate with fallback offers excluded. Notion Big 17.'],
    ['s_os', 'Preem OS', 'Side', 'Active', 'This dashboard: calendar, gym, runs, exams, builds, music.'],
    ['s_fun', 'Fun projects (12 browser apps)', 'Side', 'Live', 'Tripper, Closetly, Bloom, Freebuy, Reel Idea Lab and more. Audited and upgraded Dec 2026.'],
    ['s_port', 'Portfolio site', 'Side', 'Active', 'Next.js personal site with resume.'],
    ['s_amc', 'Alpha Mission Control', 'Side', 'Backburner', ''],
    ['s_risk', 'Enterprise Risk Intelligence & Control Assessment', 'Past', 'Live', 'Power BI + Excel. Risks spotted 25% faster across 5 audit teams.'],
    ['s_aiops', 'AI-Powered Enterprise Operations Platform', 'Past', 'Live', 'Python, Flask, SAP APIs, Power BI. Role-based access, real-time APIs.'],
    ['s_mis', 'Logistics Intelligence & Automated MIS', 'Past', 'Live', 'Python + SAP API pipeline, 4 exception rules, coordinator-wise reports.'],
    ['s_rp', 'RP tech India: AI CoE internship', 'Past', 'Live', 'Feb–May 2026. Automation worth ~4 FTEs a month.'],
    ['s_trin', 'TRINITY: Vice Chairperson', 'Extracurricular', 'Live', 'Jan 2024–May 2025. 5,000+ attendees, 40-member team.'],
    ['s_ieee', 'IEEE HSWTech-2025 paper', 'Extracurricular', 'Live', 'Decentralized blockchain ticketing, presented at MIT-WPU Pune.']
  ],
  // logged in the Claude artifact (db synced 2026-12-25); copied in once, never over a newer local record
  LOG: {
    days: { '2026-12-20': { gym: true, muscles: ['chest', 'back', 'triceps', 'biceps'], split: 'Chest + Back + Triceps + Biceps', u: 1797850661584 } },
  },
};
