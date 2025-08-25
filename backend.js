// backend.js
// Run: npm install express body-parser fs-extra dayjs
// Start: node backend.js
// Then: open http://localhost:3000

const express = require('express');
const bodyParser = require('body-parser');
const fse = require('fs-extra');
const path = require('path');
const dayjs = require('dayjs');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(bodyParser.json());
app.use(express.static(__dirname)); // serves frontend.html and static files

// --------------------------
// 1) Load & normalize data
// --------------------------
const DATA_FILES = [
  'elyx_messages_fast.json',
  '88a16321-4056-45f6-ae76-4c093b1ac466.json',
  '706aeca6-7bcf-40e4-a50a-d65d355dcb39.json'
];

function categorizeMessage(sender, message) {
  const lowerMsg = (message || '').toLowerCase();
  const lowerSender = (sender || '').toLowerCase();
  if (lowerSender.includes('medical') || lowerMsg.includes('blood test') || lowerMsg.includes('blood pressure') || lowerMsg.includes('cholesterol') || lowerMsg.includes('triglycerides')) {
    return 'medical';
  }
  if (lowerSender.includes('nutrition') || lowerMsg.includes('glucose') || lowerMsg.includes('meal') || lowerMsg.includes('diet') || lowerMsg.includes('supplements') || lowerMsg.includes('blood sugar')) {
    return 'nutrition';
  }
  if (lowerSender.includes('advik') || lowerSender.includes('rachel') || lowerMsg.includes('exercise') || lowerMsg.includes('workout') || lowerMsg.includes('hrv') || lowerMsg.includes('recovery') || lowerMsg.includes('sleep')) {
    return 'fitness';
  }
  if (lowerMsg.includes('travel') || lowerMsg.includes('schedule') || lowerMsg.includes('call') || lowerMsg.includes('check-in') || lowerSender.includes('concierge')) {
    return 'logistics';
  }
  return 'lifestyle';
}

function normalizeRecord(raw, fallbackMonth) {
  const id = raw.id || `${fallbackMonth}-${Math.random().toString(36).slice(2, 9)}`;
  const ts = raw.timestamp || raw.time || raw.date || dayjs().toISOString();
  const sender = raw.sender || 'Unknown';
  const message = raw.message || '';
  const month = raw.month || fallbackMonth || 1;
  const event_id = raw.event_id || null;
  const category = categorizeMessage(sender, message);
  return { id, timestamp: ts, sender, message, month, event_id, category };
}

function loadMessages() {
  const store = {}; // dynamically keyed by month

  for (const file of DATA_FILES) {
    const fullPath = path.join(__dirname, file);
    if (!fse.pathExistsSync(fullPath)) continue;

    try {
      const json = fse.readJSONSync(fullPath);
      if (Array.isArray(json)) {
        json.forEach(item => {
          const rec = normalizeRecord(item, item.month);
          const key = `month_${rec.month}`;
          if (!store[key]) store[key] = [];
          store[key].push(rec);
        });
      } else {
        for (const [monthKey, arr] of Object.entries(json)) {
          arr.forEach(i => {
            const mNum = parseInt(monthKey.replace("month_", ""));
            const rec = normalizeRecord(i, mNum);
            const key = `month_${mNum}`;
            if (!store[key]) store[key] = [];
            store[key].push(rec);
          });
        }
      }
    } catch (e) {
      console.error(`Failed to load ${file}: ${e.message}`);
    }
  }

  // sort each month
  for (const key of Object.keys(store)) {
    store[key].sort((a, b) => dayjs(a.timestamp).valueOf() - dayjs(b.timestamp).valueOf());
  }
  return store;
}

let MESSAGES = loadMessages();

async function persistMerged() {
  await fse.writeJSON(path.join(__dirname, 'elyx_merged_snapshot.json'), MESSAGES, { spaces: 2 });
}

// --------------------------
// 2) API routes
// --------------------------

// Get messages (all or by month)
app.get('/api/messages', (req, res) => {
  const { month } = req.query;
  if (month) {
    return res.json(MESSAGES[`month_${month}`] || []);
  }
  return res.json(MESSAGES);
});

// Stats: counts per sender + daily activity
app.get('/api/stats', (req, res) => {
  const stats = { perMonth: {}, daily: {} };
  const bump = (obj, key) => { obj[key] = (obj[key] || 0) + 1; };

  for (const [key, msgs] of Object.entries(MESSAGES)) {
    stats.perMonth[key] = {};
    for (const rec of msgs) {
      bump(stats.perMonth[key], rec.sender);
      bump(stats.daily, dayjs(rec.timestamp).format('YYYY-MM-DD'));
    }
  }
  res.json(stats);
});

// Generate a new synthetic message
app.post('/api/generate', async (req, res) => {
  const { month = 2, sender = 'System', topic = 'General Tip' } = req.body || {};
  const now = dayjs();
  const newMsg = {
    id: `gen-${now.valueOf()}`,
    timestamp: now.toISOString(),
    sender,
    message: `Generated message on ${topic}`,
    month: Number(month),
    event_id: null
  };
  const key = `month_${newMsg.month}`;
  if (!MESSAGES[key]) MESSAGES[key] = [];
  MESSAGES[key].push(newMsg);

  await persistMerged();
  res.json(newMsg);
});

// Build event list from messages
app.get('/api/events', (req, res) => {
  const allMsgs = Object.values(MESSAGES).flat();
  const events = allMsgs.map(msg => ({
    id: msg.id,
    date: msg.timestamp,
    title: `${msg.sender}: ${msg.message.substring(0, 50)}...`,
    description: msg.message,
    category: msg.category,
    related_messages: [msg],
    reasoning: 'Based on message content analysis',
    type: msg.category === 'medical' ? 'decision' : 'info'
  }));
  res.json(events);
});

// Trends extraction
app.get('/api/trends', (req, res) => {
  const allMsgs = Object.values(MESSAGES).flat();
  const trends = {
    glucose: [],
    recovery: [],
    hrv: [],
    bp: [],
    sleep_hours: [],
    exercise_hours: []
  };

  allMsgs.forEach(msg => {
    const lower = msg.message.toLowerCase();
    // Glucose
    const glucoseMatches = lower.match(/(?:glucose|blood sugar).*?(\d+)/g) || [];
    glucoseMatches.forEach(m => {
      const value = parseInt(m.replace(/[^0-9]/g, ''));
      if (!isNaN(value)) trends.glucose.push({ date: msg.timestamp, value });
    });
    // Recovery %
    const recoveryMatches = lower.match(/recovery (\d+)%/g) || [];
    recoveryMatches.forEach(m => {
      const value = parseInt(m.replace(/[^0-9]/g, ''));
      if (!isNaN(value)) trends.recovery.push({ date: msg.timestamp, value });
    });
    // HRV
    if (lower.includes('hrv is poor')) trends.hrv.push({ date: msg.timestamp, value: 'poor' });
    if (lower.includes('hrv is good')) trends.hrv.push({ date: msg.timestamp, value: 'good' });
    // Blood pressure
    if (lower.includes('blood pressure was high')) trends.bp.push({ date: msg.timestamp, value: 'high' });
    if (lower.includes('blood pressure is good')) trends.bp.push({ date: msg.timestamp, value: 'good' });
    // Sleep
    const sleepMatches = lower.match(/(\d+) hours of sleep/g) || [];
    sleepMatches.forEach(m => {
      const value = parseInt(m.replace(/[^0-9]/g, ''));
      if (!isNaN(value)) trends.sleep_hours.push({ date: msg.timestamp, value });
    });
    // Exercise
    const exerciseMatches = lower.match(/total effort is (\d+) hours/g) || [];
    exerciseMatches.forEach(m => {
      const value = parseInt(m.replace(/[^0-9]/g, ''));
      if (!isNaN(value)) trends.exercise_hours.push({ date: msg.timestamp, value });
    });
  });

  res.json(trends);
});

// --------------------------
// 3) Serve frontend.html
// --------------------------
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'frontend.html'));
});

// --------------------------
app.listen(PORT, () => {
  console.log(`Elyx server running at http://localhost:${PORT}`);
});
