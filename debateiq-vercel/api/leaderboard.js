const https = require('https');

// Vercel KV (Redis) for persistent leaderboard storage
// Uses Vercel's built-in KV store via REST API
const KV_URL = process.env.KV_REST_API_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN;

async function kvGet(key) {
  return new Promise((resolve, reject) => {
    const url = new URL(`/get/${encodeURIComponent(key)}`, KV_URL);
    const options = {
      hostname: url.hostname,
      path: url.pathname,
      method: 'GET',
      headers: { Authorization: 'Bearer ' + KV_TOKEN },
    };
    const req = https.request(options, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(d);
          resolve(parsed.result ? JSON.parse(parsed.result) : null);
        } catch { resolve(null); }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

async function kvSet(key, value) {
  return new Promise((resolve, reject) => {
    const url = new URL(`/set/${encodeURIComponent(key)}`, KV_URL);
    const body = JSON.stringify(value);
    const options = {
      hostname: url.hostname,
      path: url.pathname,
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + KV_TOKEN,
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
      },
    };
    const req = https.request(options, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => resolve(JSON.parse(d)));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

const cors = (res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
};

module.exports = async (req, res) => {
  cors(res);
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }

  const action = req.query.action;

  try {
    // CREATE
    if (req.method === 'POST' && action === 'create') {
      const { className } = req.body;
      if (!className) { res.status(400).json({ error: 'className required' }); return; }
      let code, existing = true;
      while (existing) { code = makeCode(); existing = await kvGet('class:' + code); }
      const classData = { code, className, createdAt: Date.now(), results: [] };
      await kvSet('class:' + code, classData);
      res.json({ code, className });
      return;
    }

    // SUBMIT
    if (req.method === 'POST' && action === 'submit') {
      const { code, nameA, nameB, scoreA, scoreB, topic } = req.body;
      if (!code) { res.status(400).json({ error: 'code required' }); return; }
      const classData = await kvGet('class:' + code.toUpperCase());
      if (!classData) { res.status(404).json({ error: 'Class not found' }); return; }
      classData.results.push({ nameA, nameB, scoreA, scoreB, topic, playedAt: Date.now() });
      await kvSet('class:' + code.toUpperCase(), classData);
      res.json({ ok: true });
      return;
    }

    // GET
    if (req.method === 'GET' && action === 'get') {
      const code = (req.query.code || '').toUpperCase();
      if (!code) { res.status(400).json({ error: 'code required' }); return; }
      const classData = await kvGet('class:' + code);
      if (!classData) { res.status(404).json({ error: 'Class not found. Check the code and try again.' }); return; }

      const players = {};
      classData.results.forEach(r => {
        const winner = r.scoreA > r.scoreB ? r.nameA : r.scoreB > r.scoreA ? r.nameB : null;
        [r.nameA, r.nameB].forEach(name => {
          if (!name) return;
          if (!players[name]) players[name] = { name, debates: 0, wins: 0, totalScore: 0 };
          players[name].debates++;
          players[name].totalScore += name === r.nameA ? r.scoreA : r.scoreB;
          if (winner === name) players[name].wins++;
        });
      });
      const ranked = Object.values(players).sort((a, b) =>
        b.wins !== a.wins ? b.wins - a.wins : b.totalScore - a.totalScore
      );
      res.json({ code, className: classData.className, players: ranked, totalDebates: classData.results.length });
      return;
    }

    res.status(404).json({ error: 'Not found' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
};
