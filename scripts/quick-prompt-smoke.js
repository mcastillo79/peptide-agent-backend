#!/usr/bin/env node
// Quick-reply chips fill the composer. They must not send on the first tap.
// Static checks always run. The browser half uses a 390px viewport.

const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const HTML_PATH = path.join(ROOT, 'public', 'index.html');
const OUT = process.env.QUICK_PROMPT_ARTIFACT_DIR || '/opt/cursor/artifacts';
const html = fs.readFileSync(HTML_PATH, 'utf8');

const PROMPTS = [
  ['Concise version', 'Please provide a concise, brief version of your previous response in a few sentences, keeping only the most important points.'],
  ['Fat loss', 'What peptides are best for fat loss?'],
  ['Wolverine Stack', 'Tell me about the Wolverine Stack'],
  ['Longevity', 'Best peptides for longevity and anti-aging?'],
  ['Where to source', 'Where can I source peptides safely and legally?'],
  ['Bloodwork', 'What bloodwork should I monitor on peptides?'],
  ['Beginner stack', 'Best beginner peptide stack?'],
  ['BPC-157', 'Tell me everything about BPC-157'],
  ['Jay Campbell', 'What does Jay Campbell recommend for muscle building?']
];

function fail(message) {
  console.error('FAIL ' + message);
  process.exit(1);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

const chipStart = html.indexOf('<div id="qps-slot">');
const chipEnd = html.indexOf('<div id="upload-status">');
assert(chipStart !== -1 && chipEnd > chipStart, 'quick prompt row missing');
const chips = html.slice(chipStart, chipEnd);
assert(!/sendMsg\(/.test(chips), 'a quick prompt still sends on tap');
assert(html.includes('function stageQuickPrompt'), 'stageQuickPrompt missing');
const stageFn = html.slice(html.indexOf('function stageQuickPrompt'), html.indexOf('function sendMsgFromInput'));
assert(stageFn.includes('el.value = prompt'), 'stageQuickPrompt does not fill the composer');
assert(stageFn.includes('el.focus'), 'stageQuickPrompt does not focus the composer');
assert(!/sendMsg\(/.test(stageFn), 'stageQuickPrompt calls send');
PROMPTS.forEach(function(pair) {
  assert(chips.includes('>' + pair[0] + '</button>'), 'chip label changed: ' + pair[0]);
  assert(chips.includes("stageQuickPrompt('" + pair[1] + "')"), 'chip prompt changed: ' + pair[0]);
});
const scheduleBtn = html.slice(html.indexOf('<button type="button" id="schedule-btn"'), html.indexOf('<div id="schedule-layer"'));
assert(scheduleBtn.indexOf('sendMsg') === -1, 'Schedule button sends a message');
assert(html.includes("scheduleBtn.addEventListener('click'") && html.includes('toggleSchedulePanel()'), 'Schedule button no longer opens its panel');
const mobile = html.slice(html.indexOf('@media (max-width: 720px)'), html.indexOf('@media (max-width: 520px)'));
assert(mobile.includes('#inp-area { padding-top: 30px; }'), 'mobile composer spacing missing');
assert(html.includes('#inp-area { display: flex; gap: 8px; padding: 14px 16px;'), 'desktop composer padding changed');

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
  if (ext === '.webmanifest') return 'application/manifest+json';
  return 'application/octet-stream';
}

function startServer() {
  const publicDir = path.join(ROOT, 'public');
  const server = http.createServer(function(req, res) {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const libFile = path.join(ROOT, 'lib', path.basename(urlPath));
    if (urlPath.endsWith('.js') && fs.existsSync(libFile)) {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(fs.readFileSync(libFile));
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
      send: function(method, params) {
        const id = ++nextId;
        return new Promise(function(res, rej) {
          pending.set(id, { res: res, rej: rej });
          ws.send(JSON.stringify({ id: id, method: method, params: params || {} }));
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

function waitFor(cdp, method, timeoutMs) {
  return new Promise(function(resolve, reject) {
    const timer = setTimeout(function() { reject(new Error('timed out waiting for ' + method)); }, timeoutMs || 15000);
    cdp.on(function(msg) {
      if (msg.method !== method) return;
      clearTimeout(timer);
      resolve(msg.params || {});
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
    '/usr/bin/google-chrome-stable'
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
    fail('page error: ' + text);
  }
  return result.result && result.result.value;
}

async function shot(cdp, name) {
  const image = await cdp.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(OUT, { recursive: true });
  const file = path.join(OUT, name);
  fs.writeFileSync(file, Buffer.from(image.data, 'base64'));
  return file;
}

async function main() {
  const started = await startServer();
  const bin = chromePath();
  if (!bin) fail('google-chrome is not installed');
  const userData = fs.mkdtempSync(path.join(require('os').tmpdir(), 'quick-prompt-'));
  const debugPort = 9600 + Math.floor(Math.random() * 300);
  let chromeLog = '';
  const chrome = spawn(bin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--remote-debugging-port=' + debugPort,
    '--user-data-dir=' + userData,
    'about:blank'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });
  chrome.stdout.on('data', function(chunk) { chromeLog += chunk.toString(); });
  chrome.stderr.on('data', function(chunk) { chromeLog += chunk.toString(); });
  let cdp;
  let browser;
  try {
    const version = await waitForJson('http://127.0.0.1:' + debugPort + '/json/version');
    browser = await connectCdp(version.webSocketDebuggerUrl);
    const created = await browser.send('Target.createTarget', { url: 'about:blank' });
    const targets = await getJson('http://127.0.0.1:' + debugPort + '/json/list');
    const page = targets.find(function(target) { return target.id === created.targetId; });
    if (!page || !page.webSocketDebuggerUrl) fail('no page target. chrome: ' + chromeLog.slice(-500));
    cdp = await connectCdp(page.webSocketDebuggerUrl);
    cdp.on(function(msg) {
      if (msg.method !== 'Fetch.requestPaused') return;
      const body = Buffer.from('/* firebase stub */').toString('base64');
      cdp.send('Fetch.fulfillRequest', {
        requestId: msg.params.requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'Content-Type', value: 'text/javascript' }],
        body: body
      }).catch(function() {});
    });
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*firebasejs*', requestStage: 'Request' }, { urlPattern: '*gstatic.com*', requestStage: 'Request' }] });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: "try{localStorage.setItem('peptideUserProfile', JSON.stringify({name:'Alex',age:'34',state:'Florida',goal:'Longevity',conditions:'None noted',experience:'No prior peptide experience'})); localStorage.setItem('peptideTheme','light'); localStorage.removeItem('peptideUserEmail'); localStorage.removeItem('peptideChatHistory');}catch(e){}"
    });
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true
    });
    const loaded = waitFor(cdp, 'Page.loadEventFired', 20000);
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:' + started.port + '/' });
    await loaded;
    await evaluate(cdp, "new Promise(function(resolve){ if (document.getElementById('cinput') && typeof stageQuickPrompt === 'function') resolve(true); else document.addEventListener('DOMContentLoaded', function(){ resolve(true); }); })");
    await evaluate(cdp, `new Promise(function(resolve){
      (function wait(){ if (window.historyReady) resolve(true); else setTimeout(wait, 40); })();
    })`);
    await evaluate(cdp, [
      '(function(){',
      '  window.__chatPosts = [];',
      '  var orig = window.fetch;',
      '  window.fetch = function(url, opts) {',
      '    var href = String(url || "");',
      '    if (href.indexOf("/chat") !== -1) {',
      '      window.__chatPosts.push((opts && opts.body) || "");',
      '      var body = "data: " + JSON.stringify({type:"content_block_delta", delta:{text:"Educational note."}}) + "\\n\\n";',
      '      return Promise.resolve(new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } }));',
      '    }',
      '    return orig.apply(this, arguments);',
      '  };',
      '})()'
    ].join('\n'));

    const layout = await evaluate(cdp, `(function(){
      var chip = document.querySelector('#qps .qb');
      var input = document.getElementById('cinput');
      var schedule = document.getElementById('schedule-btn');
      var cr = chip.getBoundingClientRect();
      var ir = input.getBoundingClientRect();
      var sr = schedule.getBoundingClientRect();
      return {
        width: window.innerWidth,
        gap: Math.round(ir.top - cr.bottom),
        scheduleGap: Math.round(ir.top - sr.bottom),
        users: document.querySelectorAll('#msgs .msg.usr').length,
        posts: window.__chatPosts.length
      };
    })()`);
    assert(layout.width === 390, 'viewport width was ' + layout.width);
    assert(layout.gap >= 40, 'chip-to-input gap was ' + layout.gap);
    assert(layout.scheduleGap >= 36, 'schedule-to-input gap was ' + layout.scheduleGap);
    assert(layout.users === 0 && layout.posts === 0, 'page sent before any tap');
    await shot(cdp, 'chips-after-spacing-mobile.png');

    const staged = await evaluate(cdp, `(function(){
      var buttons = document.querySelectorAll('#qps .qb');
      buttons[0].click();
      var afterFirst = document.getElementById('cinput').value;
      buttons[1].click();
      var input = document.getElementById('cinput');
      return {
        first: afterFirst,
        value: input.value,
        focused: document.activeElement === input,
        caret: input.selectionStart,
        end: input.selectionEnd,
        users: document.querySelectorAll('#msgs .msg.usr').length,
        posts: window.__chatPosts.length,
        busy: window.busy
      };
    })()`);
    assert(staged.first === PROMPTS[0][1], 'first chip did not fill its prompt: ' + JSON.stringify(staged.first));
    assert(staged.value === PROMPTS[1][1], 'second chip did not replace the draft: ' + JSON.stringify(staged.value));
    assert(staged.focused === true, 'composer was not focused');
    assert(staged.caret === staged.value.length && staged.end === staged.value.length, 'caret was not at the end of the draft');
    assert(staged.users === 0, 'chip tap added a user message');
    assert(staged.posts === 0, 'chip tap called /chat');
    assert(staged.busy === false, 'chip tap marked the composer busy');
    await shot(cdp, 'chips-after-staged-mobile.png');

    const edited = PROMPTS[1][1].replace('?', ' for a beginner?');
    const sent = await evaluate(cdp, `new Promise(function(resolve){
      var input = document.getElementById('cinput');
      input.value = ${JSON.stringify(edited)};
      input.focus();
      document.getElementById('sbtn').click();
      var started = Date.now();
      (function wait(){
        var usr = document.querySelector('#msgs .msg.usr');
        if (window.__chatPosts.length && usr) {
          resolve({
            posts: window.__chatPosts.length,
            body: window.__chatPosts[0],
            text: usr.textContent,
            input: document.getElementById('cinput').value,
            users: document.querySelectorAll('#msgs .msg.usr').length
          });
          return;
        }
        if (Date.now() - started > 4000) resolve({ timeout: true, posts: window.__chatPosts.length, users: document.querySelectorAll('#msgs .msg.usr').length });
        else setTimeout(wait, 30);
      })();
    })`);
    assert(!sent.timeout, 'send arrow did not send: ' + JSON.stringify(sent));
    assert(sent.users === 1, 'send arrow created ' + sent.users + ' user messages');
    assert(sent.text.indexOf(edited) !== -1, 'sent bubble was ' + JSON.stringify(sent.text));
    assert(sent.body.indexOf(edited) !== -1, 'chat request did not include the edited draft');
    assert(sent.input === '', 'composer was not cleared after send');

    const schedule = await evaluate(cdp, `new Promise(function(resolve){
      var before = window.__chatPosts.length;
      var users = document.querySelectorAll('#msgs .msg.usr').length;
      document.getElementById('schedule-btn').click();
      var started = Date.now();
      (function wait(){
        var layer = document.getElementById('schedule-layer');
        var open = !!(layer && !layer.hidden && layer.classList.contains('open'));
        if (open || Date.now() - started > 1000) {
          resolve({
            posts: window.__chatPosts.length - before,
            users: document.querySelectorAll('#msgs .msg.usr').length - users,
            expanded: document.getElementById('schedule-btn').getAttribute('aria-expanded'),
            hidden: layer ? layer.hidden : null,
            open: open,
            title: document.getElementById('schedule-title') && document.getElementById('schedule-title').textContent
          });
          return;
        }
        setTimeout(wait, 30);
      })();
    })`);
    assert(schedule.posts === 0, 'Schedule tap sent a chat message');
    assert(schedule.users === 0, 'Schedule tap added a user message');
    assert(schedule.expanded === 'true' && schedule.open === true, 'Schedule tap did not open the day sheet: ' + JSON.stringify(schedule));
    assert(schedule.title === 'Your example day', 'schedule title changed');

    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 900,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false
    });
    const desktop = await evaluate(cdp, `(function(){
      var area = document.getElementById('inp-area');
      return {
        width: window.innerWidth,
        pad: getComputedStyle(area).paddingTop
      };
    })()`);
    assert(desktop.width === 900, 'desktop width was ' + desktop.width);
    assert(desktop.pad === '14px', 'desktop composer padding changed to ' + desktop.pad);

    console.log('ok quick prompts gap=' + layout.gap + ' scheduleGap=' + layout.scheduleGap);
  } finally {
    if (cdp) cdp.close();
    if (browser) browser.close();
    chrome.kill('SIGKILL');
    started.server.close();
  }
}

main().catch(function(err) {
  console.error(err);
  process.exit(1);
});
