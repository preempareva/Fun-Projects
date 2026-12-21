/* Sample data so the app runs from a fresh clone. Copy this file to js/data.js and put your own in it;
   js/data.js loads first and is ignored by git, so this sample is only used when it is missing. */
window.PREEM_DATA = window.PREEM_DATA || {
  ME: { name: 'Alex', role: 'Analyst', goalDate: '2027-05-31', goalText: 'Lean build' },
  NOTION: { synced: '', pages: [] }, // [title, description, https link]
  REPLAY: null, // { year, minutes, url, artists:[...], songs:[[title, artist]], albums:[[title, artist]] }
  PLAYLISTS: [
    ['Morning focus', 'Mood', 'Chill', '#1e3a8a,#60a5fa'], ['Heavy sets', 'Mood', 'Gym', '#7f1d1d,#f97316'],
    ['Night drive', 'Mood', 'Late night', '#0f0f0f,#d4d4d4'], ['Long ride', 'Mood', 'Ride', '#1f2937,#9ca3af']
  ],
  BUCKET: [['Artist you want to see'], ['Artist you have seen', 1, 2, ['First time', 'Second time']]], // [artist, seen, times, notes]
  HOLIDAYS: [['2027-01-26', 'Republic Day']], // office holidays; Mon-Fri is otherwise an office day
  SEED: [
    ['s_demo1', 'Personal dashboard', 'Side', 'Active', 'Calendar, gym, runs, exams, projects, music.'],
    ['s_demo2', 'Portfolio site', 'Side', 'Live', '']
  ]
};
