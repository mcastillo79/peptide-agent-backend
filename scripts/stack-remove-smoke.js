#!/usr/bin/env node
// My Stack Remove buttons for Conditions, Medications and hormones, and stack
// items. Static checks plus a 390px headless Chrome tap pass.

const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');
const facts = require('../lib/known-facts');

const ROOT = path.join(__dirname, '..');
const HTML_PATH = path.join(ROOT, 'public', 'index.html');
const html = fs.readFileSync(HTML_PATH, 'utf8');

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

function hasFact(profile, key) {
  return (profile.items || []).some(function(item) { return item.key === key; });
}

const LONG_CONDITION = 'A 10 MG vile of Kisspeptin and I mixed that with bacteriostatic water last night';
const SPECIAL_CONDITION = 'Friend said "same protocol" (low iron) & jittery';
const EDITED_CONDITION = 'Felt very jittery and low energy';

const seeded = facts.normalizeFacts({
  version: 1,
  items: [
    { key: 'condition:' + LONG_CONDITION.toLowerCase().replace(/[^a-z0-9+.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60), category: 'condition', text: LONG_CONDITION, source: 'conversation' },
    { key: 'condition:friend-said-same-protocol-low-iron-jittery', category: 'condition', text: SPECIAL_CONDITION, source: 'user' },
    { key: 'condition:felt-very-jittery-and-low-energy', category: 'condition', text: EDITED_CONDITION, source: 'conversation' },
    { key: 'condition:1mg-troches', category: 'condition', text: '1mg troches', source: 'conversation' },
    { key: 'medication:tadalafil', category: 'medication', text: 'Tadalafil (user reported 5 mg)', source: 'conversation' }
  ],
  dismissed: []
});
assert(seeded.items.length === 5, 'seed facts were rejected: ' + JSON.stringify(seeded));

const dismissedLong = facts.dismissFact(seeded, seeded.items.filter(function(item) { return item.text === LONG_CONDITION; })[0].key);
assert(!dismissedLong.items.some(function(item) { return item.text === LONG_CONDITION; }), 'long condition dismiss failed');
const restored = facts.absorbMessages(dismissedLong, [
  { role: 'user', content: 'I have ' + LONG_CONDITION + '.' },
  { role: 'user', content: 'What should I watch for with sleep?' }
]);
assert(!restored.items.some(function(item) { return item.text === LONG_CONDITION; }), 'removed long condition came back from history');

const dismissedMed = facts.dismissFact(seeded, 'medication:tadalafil');
assert(!hasFact(dismissedMed, 'medication:tadalafil'), 'tadalafil dismiss failed');
assert((dismissedMed.dismissed || []).indexOf('medication:tadalafil') !== -1, 'tadalafil was not recorded as dismissed');

assert(html.includes('data-fact-remove="1"'), 'fact Remove button is missing a valued data-fact-remove attribute');
assert(html.includes('closestKnownFactRemove'), 'fact Remove lookup helper missing');
assert(html.includes('removeKnownFactByKey'), 'fact Remove handler missing');
assert(html.includes("data-action=\"remove\""), 'stack Remove button missing');
assert(html.includes('min-height: 44px'), 'Remove tap target size missing');
assert(html.includes('Not medical advice. All information is hypothetical and for educational purposes only.'), 'educational disclaimer missing');
assert(!html.includes("!(btn.getAttribute && btn.getAttribute('data-fact-remove'))"), 'fact Remove still treats a boolean data attribute as missing');

const scripts = Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g)).map(function(match) {
  return match[1];
});
scripts.forEach(function(code, index) {
  try {
    new vm.Script(code, { filename: 'inline-' + index + '.js' });
  } catch (err) {
    fail('inline script ' + index + ' did not parse: ' + err.message);
  }
});

function contentType(filePath) {
  const ext = path.extname(filePath);
  if (ext === '.html') return 'text/html; charset=utf-8';
  if (ext === '.js') return 'text/javascript';
  if (ext === '.png') return 'image/png';
  if (ext === '.webmanifest') return 'application/manifest+json';
  return 'application/octet-stream';
}

function startServer() {
  const publicDir = path.join(ROOT, 'public');
  const server = http.createServer(function(req, res) {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (urlPath === '/lab-markers.js' || urlPath === '/lab-compare.js' || urlPath === '/routine-stack.js' || urlPath === '/stack-chips.js' || urlPath === '/resume-history.js' || urlPath === '/known-facts.js' || urlPath === '/transcript.js' || urlPath === '/educational-disclaimer.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(fs.readFileSync(path.join(ROOT, 'lib', path.basename(urlPath))));
      return;
    }
    const rel = urlPath === '/' ? '/index.html' : urlPath;
    const full = path.normalize(path.join(publicDir, rel));
    if (!full.startsWith(publicDir)) {
      res.writeHead(403);
      res.end();
      return;
    }
    fs.readFile(full, function(err, data) {
      if (err) {
        res.writeHead(404);
        res.end('missing');
        return;
      }
      res.writeHead(200, { 'Content-Type': contentType(full) });
      res.end(data);
    });
  });
  return new Promise(function(resolve) {
    server.listen(0, '127.0.0.1', function() {
      resolve({ server: server, port: server.address().port });
    });
  });
}

function connectCdp(wsUrl) {
  return new Promise(function(resolve, reject) {
    const ws = new WebSocket(wsUrl);
    let nextId = 0;
    const pending = new Map();
    const listeners = [];
    const api = {
      send: function(method, params, sessionId) {
        const id = ++nextId;
        return new Promise(function(res, rej) {
          pending.set(id, { res: res, rej: rej });
          const payload = { id: id, method: method, params: params || {} };
          if (sessionId) payload.sessionId = sessionId;
          ws.send(JSON.stringify(payload));
        });
      },
      on: function(fn) { listeners.push(fn); },
      close: function() { try { ws.close(); } catch (e) {} }
    };
    ws.addEventListener('open', function() { resolve(api); });
    ws.addEventListener('error', function() { reject(new Error('CDP websocket failed')); });
    ws.addEventListener('message', function(ev) {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const waiter = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) waiter.rej(new Error(msg.error.message || JSON.stringify(msg.error)));
        else waiter.res(msg.result || {});
        return;
      }
      listeners.forEach(function(fn) {
        try { fn(msg); } catch (e) {}
      });
    });
  });
}

async function getJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('GET ' + url + ' -> ' + res.status);
  return res.json();
}

async function waitForJson(url) {
  let last = '';
  for (let i = 0; i < 50; i++) {
    try {
      return await getJson(url);
    } catch (err) {
      last = err.message;
      await new Promise(function(resolve) { setTimeout(resolve, 200); });
    }
  }
  throw new Error('debugger never came up: ' + last);
}

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/local/bin/google-chrome'
  ].filter(Boolean);
  return candidates.find(function(candidate) { return fs.existsSync(candidate); }) || '';
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression: expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    const text = (details.exception && details.exception.description) || details.text || JSON.stringify(details);
    fail('page error: ' + text + '\n---\n' + String(expression).slice(0, 240));
  }
  return result.result && result.result.value;
}

async function tapSelector(cdp, selector) {
  const box = await evaluate(cdp, `(function() {
    var el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'nearest' });
    var r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`);
  assert(box && box.w > 0 && box.h > 0, 'could not tap ' + selector);
  assert(box.h >= 44 && box.w >= 44, selector + ' tap target was ' + box.w + 'x' + box.h);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ x: box.x, y: box.y }]
  });
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: []
  });
  await new Promise(function(resolve) { setTimeout(resolve, 80); });
  return box;
}

const SEED_FACTS = {
  version: 1,
  items: seeded.items,
  dismissed: []
};

const SEED = `
localStorage.setItem('peptideUserProfile', JSON.stringify({name:'Alex',age:'34',state:'Florida',goal:'Longevity',conditions:'None noted',experience:'No prior peptide experience'}));
localStorage.setItem('peptideTheme', 'light');
localStorage.removeItem('peptideUserEmail');
localStorage.setItem('peptideChatHistory', JSON.stringify([
  { role: 'user', content: 'My profile: Name: Alex. Age/Sex: 34. State: Florida. Primary goal: Longevity. Conditions/medications: None noted. Peptide experience: No prior peptide experience.' },
  { role: 'assistant', content: 'Thanks Alex.' },
  { role: 'user', content: 'I have 1mg troches. I have ${LONG_CONDITION.replace(/'/g, "\\'")}. I take tadalafil 5 mg.' },
  { role: 'assistant', content: 'I will keep that in mind.' },
  { role: 'user', content: 'What should I watch for with sleep?' },
  { role: 'assistant', content: 'Sleep can change with training load and evening meals.' }
]));
localStorage.setItem('peptideKnownFacts', ${JSON.stringify(JSON.stringify(SEED_FACTS))});
localStorage.setItem('peptideUserStack', JSON.stringify([
  { id: 's-bpc', name: 'BPC-157', dose: '250 mcg', schedule: 'daily', notes: 'keep this note', status: 'taking', active: true },
  { id: 's-zinc', name: 'Zinc', dose: '25 mg', schedule: 'daily', notes: '', status: 'taking', active: true }
]));
`;

async function openStack(cdp) {
  await evaluate(cdp, `(function() {
    switchTab('stack');
    renderStack();
    renderKnownFacts(true);
    return true;
  })()`);
}

async function factState(cdp) {
  return evaluate(cdp, `(function() {
    var facts = JSON.parse(localStorage.getItem('peptideKnownFacts') || '{}');
    var stack = JSON.parse(localStorage.getItem('peptideUserStack') || '[]');
    var cards = Array.prototype.map.call(document.querySelectorAll('#known-facts-list .stack-item'), function(card) {
      var input = card.querySelector('[data-fact-edit]');
      var cat = card.querySelector('.fact-cat');
      var btn = card.querySelector('[data-fact-remove]');
      var rect = btn ? btn.getBoundingClientRect() : { width: 0, height: 0 };
      return {
        key: input && input.getAttribute('data-key'),
        text: input && input.value,
        cat: cat && cat.textContent,
        removeH: rect.height,
        removeW: rect.width
      };
    });
    return {
      width: window.innerWidth,
      facts: facts,
      stack: stack,
      cards: cards,
      stackNames: Array.prototype.map.call(document.querySelectorAll('#stack-list .stack-name'), function(node) { return node.textContent; }),
      knownText: document.getElementById('known-facts-list').textContent
    };
  })()`);
}

async function main() {
  const started = await startServer();
  const bin = chromePath();
  if (!bin) fail('google-chrome is not installed');
  const userData = fs.mkdtempSync(path.join(require('os').tmpdir(), 'stack-remove-'));
  const debugPort = 9800 + Math.floor(Math.random() * 150);
  const chrome = spawn(bin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--remote-debugging-port=' + debugPort,
    '--user-data-dir=' + userData,
    '--allow-insecure-localhost',
    'about:blank'
  ], { stdio: 'ignore' });
  let browser;
  let cdp;
  try {
    const version = await waitForJson('http://127.0.0.1:' + debugPort + '/json/version');
    browser = await connectCdp(version.webSocketDebuggerUrl);
    const created = await browser.send('Target.createTarget', { url: 'about:blank' });
    const targets = await getJson('http://127.0.0.1:' + debugPort + '/json/list');
    const page = targets.find(function(target) { return target.id === created.targetId; }) || targets.find(function(target) { return target.type === 'page'; });
    if (!page || !page.webSocketDebuggerUrl) fail('no page target');
    cdp = await connectCdp(page.webSocketDebuggerUrl);
    cdp.on(function(msg) {
      if (msg.method !== 'Fetch.requestPaused') return;
      cdp.send('Fetch.fulfillRequest', {
        requestId: msg.params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }],
        body: Buffer.from('/* firebase stub */').toString('base64')
      }).catch(function() {});
    });
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*gstatic.com*', requestStage: 'Request' }, { urlPattern: '*firebasejs*', requestStage: 'Request' }] });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'try{' + SEED + '}catch(e){}' });
    const loaded = new Promise(function(resolve) {
      cdp.on(function(msg) { if (msg.method === 'Page.loadEventFired') resolve(); });
    });
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:' + started.port + '/' });
    await Promise.race([
      loaded,
      new Promise(function(_, reject) { setTimeout(function() { reject(new Error('page load timed out')); }, 20000); })
    ]);
    await evaluate(cdp, "new Promise(function(resolve){ if (document.getElementById('known-facts-list') && typeof renderKnownFacts === 'function') resolve(true); else document.addEventListener('DOMContentLoaded', function(){ resolve(true); }); })");
    await openStack(cdp);

    let state = await factState(cdp);
    assert(state.width === 390, 'viewport width was ' + state.width);
    assert(state.cards.length >= 5, 'seeded fact cards missing: ' + JSON.stringify(state.cards));
    assert(state.cards.every(function(card) { return card.removeH >= 44 && card.removeW >= 44; }), 'Remove tap targets too small: ' + JSON.stringify(state.cards));
    assert(state.knownText.indexOf('Conditions') !== -1, 'Conditions section missing');
    assert(state.knownText.indexOf('Medications and hormones') !== -1, 'Medications section missing');
    assert(state.stackNames.indexOf('BPC-157') !== -1 && state.stackNames.indexOf('Zinc') !== -1, 'stack items missing');

    await tapSelector(cdp, '[data-fact-remove][data-key="condition:1mg-troches"]');
    state = await factState(cdp);
    assert(!state.cards.some(function(card) { return card.key === 'condition:1mg-troches'; }), '1mg troches card stayed after Remove');
    assert(!(state.facts.items || []).some(function(item) { return item.key === 'condition:1mg-troches'; }), '1mg troches stayed in saved facts');
    assert((state.facts.dismissed || []).indexOf('condition:1mg-troches') !== -1, '1mg troches was not dismissed');

    const longKey = seeded.items.filter(function(item) { return item.text === LONG_CONDITION; })[0].key;
    await tapSelector(cdp, '[data-fact-remove][data-key="' + longKey + '"]');
    state = await factState(cdp);
    assert(!state.cards.some(function(card) { return card.key === longKey; }), 'long condition card stayed after Remove');

    await tapSelector(cdp, '[data-fact-remove][data-key="condition:friend-said-same-protocol-low-iron-jittery"]');
    state = await factState(cdp);
    assert(!state.cards.some(function(card) { return card.key === 'condition:friend-said-same-protocol-low-iron-jittery'; }), 'special-character condition stayed after Remove');

    await evaluate(cdp, `(function() {
      var input = document.querySelector('[data-fact-edit][data-key="condition:felt-very-jittery-and-low-energy"]');
      if (!input) return false;
      input.focus();
      input.value = 'Felt very jittery and low energy, edited "note" (low iron)';
      return document.activeElement === input;
    })()`);
    await tapSelector(cdp, '[data-fact-remove][data-key="condition:felt-very-jittery-and-low-energy"]');
    await new Promise(function(resolve) { setTimeout(resolve, 40); });
    state = await factState(cdp);
    assert(!state.cards.some(function(card) { return (card.text || '').indexOf('Felt very jittery') !== -1; }), 'edited condition stayed after Remove: ' + JSON.stringify(state.cards));
    assert(!(state.facts.items || []).some(function(item) { return (item.text || '').indexOf('Felt very jittery') !== -1; }), 'edited condition stayed in saved facts');

    await tapSelector(cdp, '[data-fact-remove][data-key="medication:tadalafil"]');
    state = await factState(cdp);
    assert(!state.cards.some(function(card) { return card.key === 'medication:tadalafil'; }), 'Tadalafil card stayed after Remove');
    assert(!(state.facts.items || []).some(function(item) { return item.key === 'medication:tadalafil'; }), 'Tadalafil stayed in saved facts');

    await tapSelector(cdp, '#stack-list [data-action="remove"][data-id="s-zinc"]');
    state = await factState(cdp);
    assert(state.stackNames.indexOf('Zinc') === -1, 'Zinc stack card stayed after Remove');
    assert(!(state.stack || []).some(function(item) { return item.id === 's-zinc'; }), 'Zinc stayed in saved stack');
    assert(state.stackNames.indexOf('BPC-157') !== -1, 'removing Zinc also removed BPC-157');

    await evaluate(cdp, 'refreshKnownFacts()');
    state = await factState(cdp);
    assert(!(state.facts.items || []).some(function(item) { return item.key === 'condition:1mg-troches' || item.key === 'medication:tadalafil' || item.key === longKey; }), 'refreshKnownFacts restored a removed fact: ' + JSON.stringify(state.facts.items));

    const persistedFacts = await evaluate(cdp, "localStorage.getItem('peptideKnownFacts')");
    const persistedStack = await evaluate(cdp, "localStorage.getItem('peptideUserStack')");
    const reloaded = new Promise(function(resolve) {
      cdp.on(function(msg) { if (msg.method === 'Page.loadEventFired') resolve(); });
    });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: 'try{localStorage.setItem("peptideKnownFacts", ' + JSON.stringify(persistedFacts) + '); localStorage.setItem("peptideUserStack", ' + JSON.stringify(persistedStack) + ');}catch(e){}'
    });
    await cdp.send('Page.reload', { ignoreCache: true });
    await Promise.race([
      reloaded,
      new Promise(function(_, reject) { setTimeout(function() { reject(new Error('reload timed out')); }, 20000); })
    ]);
    await evaluate(cdp, "new Promise(function(resolve){ if (document.getElementById('known-facts-list') && typeof renderKnownFacts === 'function') resolve(true); else document.addEventListener('DOMContentLoaded', function(){ resolve(true); }); })");
    await openStack(cdp);
    state = await factState(cdp);
    assert(!(state.facts.items || []).some(function(item) { return item.key === 'condition:1mg-troches' || item.key === 'medication:tadalafil' || item.key === longKey; }), 'removed facts came back after reload: ' + JSON.stringify(state.facts.items));
    assert(!state.cards.some(function(card) { return card.key === 'medication:tadalafil' || card.key === 'condition:1mg-troches'; }), 'removed cards came back after reload');
    assert(!(state.stack || []).some(function(item) { return item.id === 's-zinc'; }), 'removed stack item came back after reload');
    assert((state.stack || []).some(function(item) { return item.id === 's-bpc'; }), 'remaining stack item disappeared after reload');

    console.log('stack remove smoke passed');
  } finally {
    if (cdp) cdp.close();
    if (browser) browser.close();
    chrome.kill();
    if (started && started.server) started.server.close();
  }
}

main().catch(function(err) {
  console.error('FAIL ' + (err && err.stack || err));
  process.exit(1);
});
