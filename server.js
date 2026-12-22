const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
  const reqPath = req.url === '/' ? '/index.html' : decodeURIComponent(req.url);
  const fullPath = path.join(__dirname, reqPath);

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Arquivo index.html nao encontrado na pasta do servidor.');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  ws.on('message', (raw) => {
    const msg = raw.toString();
    wss.clients.forEach((client) => {
      if (client !== ws && client.readyState === 1) {
        client.send(msg);
      }
    });
  });
});

function getWifiIP() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return 'localhost';
}

server.listen(PORT, '0.0.0.0', () => {
  const ip = getWifiIP();
  console.log('===============================================');
  console.log(' SERVIDOR DO JOGO ONLINE NO WI-FI!');
  console.log(` No PC abra:      http://localhost:${PORT}`);
  console.log(` No Celular abra: http://${ip}:${PORT}`);
  console.log('===============================================');
});
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');

const PORT = 3000;
const KINGDOM_FILE = path.join(__dirname, 'kingdom-server.json');
const TWO_WEEKS_MS = 14 * 24 * 60 * 60 * 1000;
const VOTE_DURATION_MS = 24 * 60 * 60 * 1000;

const DEFAULT_KINGDOM = {
  treasury: 0,
  lordLogin: '',
  lordTermEndsAt: 0,
  voteEndsAt: Date.now() + VOTE_DURATION_MS,
  voteDurationHours: 24,
  candidates: {},
  costs: { metinRain: 50000, buffExp: 80000, buffDrop: 80000, buffGold: 80000, buffAtk: 100000, pullPlayers: 25000 },
  buffDurationsMin: { buffExp: 30, buffDrop: 30, buffGold: 30, buffAtk: 30 },
  buffValuesPct: { buffExp: 50, buffDrop: 50, buffGold: 50, buffAtk: 25 },
  activeBuffs: { buffExp: 0, buffDrop: 0, buffGold: 0, buffAtk: 0 }
};

function loadServerKingdom() {
  try {
    if (fs.existsSync(KINGDOM_FILE)) {
      const p = JSON.parse(fs.readFileSync(KINGDOM_FILE, 'utf8'));
      return {
        ...JSON.parse(JSON.stringify(DEFAULT_KINGDOM)),
        ...p,
        costs: { ...DEFAULT_KINGDOM.costs, ...(p.costs || {}) },
        buffDurationsMin: { ...DEFAULT_KINGDOM.buffDurationsMin, ...(p.buffDurationsMin || {}) },
        buffValuesPct: { ...DEFAULT_KINGDOM.buffValuesPct, ...(p.buffValuesPct || {}) },
        activeBuffs: { ...DEFAULT_KINGDOM.activeBuffs, ...(p.activeBuffs || {}) }
      };
    }
  } catch (_) {}
  return JSON.parse(JSON.stringify(DEFAULT_KINGDOM));
}

let serverKingdom = loadServerKingdom();

function saveServerKingdom() {
  try {
    fs.writeFileSync(KINGDOM_FILE, JSON.stringify(serverKingdom, null, 2), 'utf8');
  } catch (_) {}
}

function broadcastAll(obj, excludeWs = null) {
  const raw = JSON.stringify(obj);
  wss.clients.forEach((client) => {
    if (client !== excludeWs && client.readyState === 1) {
      client.send(raw);
    }
  });
}

function broadcastKingdomState() {
  saveServerKingdom();
  broadcastAll({ __ulwNet: true, type: 'kingdom_state', data: serverKingdom });
}

const server = http.createServer((req, res) => {
  const reqPath = req.url === '/' ? '/index.html' : decodeURIComponent(req.url);
  const fullPath = path.join(__dirname, reqPath);

  fs.readFile(fullPath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Arquivo index.html nao encontrado na pasta do servidor.');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  // Envia o Cofre e Eleição únicos do servidor assim que o jogador conecta
  ws.send(JSON.stringify({ __ulwNet: true, type: 'kingdom_state', data: serverKingdom }));

  ws.on('message', (raw) => {
    let msg = null;
    try { msg = JSON.parse(raw.toString()); } catch (_) { return; }
    if (!msg || !msg.__ulwNet) return;

    const actor = String(msg.account || '').trim();
    const isAdm = actor.toUpperCase() === 'ADM';

    if (msg.type === 'kingdom_action') {
      const act = msg.data || {};
      const now = Date.now();

      if (act.action === 'add_tax') {
        serverKingdom.treasury += Math.max(0, Math.floor(Number(act.amount) || 0));
      } else if (act.action === 'adm_treasury' && isAdm) {
        serverKingdom.treasury += Math.floor(Number(act.amount) || 0);
      } else if (act.action === 'candidate' && actor) {
        const votingOpen = !serverKingdom.lordLogin || now >= serverKingdom.lordTermEndsAt;
        if (votingOpen && !serverKingdom.candidates[actor]) {
          serverKingdom.candidates[actor] = { votes: 0, voters: [] };
        }
      } else if (act.action === 'vote' && actor) {
        const votingOpen = !serverKingdom.lordLogin || now >= serverKingdom.lordTermEndsAt;
        const entry = serverKingdom.candidates[act.target];
        if (votingOpen && entry) {
          entry.voters = entry.voters || [];
          if (!entry.voters.includes(actor)) {
            entry.voters.push(actor);
            entry.votes = (entry.votes || 0) + 1;
          }
        }
      } else if (act.action === 'finish_vote' && isAdm) {
        let best = '', maxV = 0;
        for (const [k, inf] of Object.entries(serverKingdom.candidates)) {
          if ((inf.votes || 0) > maxV) { maxV = inf.votes; best = k; }
        }
        if (best) {
          serverKingdom.lordLogin = best;
          serverKingdom.lordTermEndsAt = now + TWO_WEEKS_MS;
          serverKingdom.voteEndsAt = 0;
        }
      } else if (act.action === 'reset_vote' && isAdm) {
        serverKingdom.lordLogin = '';
        serverKingdom.lordTermEndsAt = 0;
        serverKingdom.candidates = {};
        serverKingdom.voteEndsAt = now + (Number(serverKingdom.voteDurationHours) || 24) * 3600000;
      } else if (act.action === 'spend_treasury') {
        const isLord = serverKingdom.lordLogin && serverKingdom.lordTermEndsAt > now && actor.toLowerCase() === serverKingdom.lordLogin.toLowerCase();
        const cost = Math.max(0, Math.floor(Number(act.cost) || 0));
        if ((isLord || isAdm) && serverKingdom.treasury >= cost) {
          serverKingdom.treasury -= cost;
          if (act.buffKey) {
            const mins = Number(serverKingdom.buffDurationsMin[act.buffKey]) || 30;
            serverKingdom.activeBuffs[act.buffKey] = now + mins * 60000;
          }
        }
      } else if (act.action === 'adm_buff' && isAdm) {
        const keys = act.buffKey === 'ALL' ? ['buffAtk', 'buffExp', 'buffDrop', 'buffGold'] : [act.buffKey];
        keys.forEach((k) => {
          const mins = Number(serverKingdom.buffDurationsMin[k]) || 30;
          serverKingdom.activeBuffs[k] = act.enable ? (now + mins * 60000) : 0;
        });
      } else if (act.action === 'adm_config' && isAdm && act.cfg) {
        serverKingdom.voteDurationHours = Math.max(1, Number(act.cfg.voteDurationHours) || 24);
        Object.assign(serverKingdom.buffValuesPct, act.cfg.buffValuesPct || {});
        Object.assign(serverKingdom.buffDurationsMin, act.cfg.buffDurationsMin || {});
      }

      broadcastKingdomState();
      return;
    }

    // Repassa posição, chat, chuva de metins e puxar jogadores para os demais
    broadcastAll(msg, ws);
  });
});

function getWifiIP() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return 'localhost';
}

server.listen(PORT, '0.0.0.0', () => {
  const ip = getWifiIP();
  console.log('===============================================');
  console.log(' SERVIDOR DO JOGO ONLINE (COFRE UNICO ATIVO)!');
  console.log(` No PC abra:      http://localhost:${PORT}`);
  console.log(` No Celular abra: http://${ip}:${PORT}`);
  console.log('===============================================');
});
