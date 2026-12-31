'use strict';

// ---------- constants ----------
const LEVELS = 5;          // levels per game
const QUESTIONS = 5;       // questions per level

// ---------- state & helpers ----------
const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
let soundOn = store.get('sound', true);
// voice & sound settings (per device)
const VOICE_DEFAULTS = { pitch: 1.2, rate: 0.85, voiceURI: '', speech: true, sfx: true, sfxVol: 0.6 };
let voiceCfg = { ...VOICE_DEFAULTS, ...store.get('voice', {}) };
const saveVoice = () => store.set('voice', voiceCfg);
// players = [{ id, name, avatar, score, progress: { [game]: { unlocked, best: { [level]: stars } } } }]
let players = store.get('players', []);
let currentId = store.get('currentPlayer', null);
const AVATARS = ['🐶', '🐱', '🐰', '🐼', '🦁', '🐸', '🐵', '🦄', '🐯', '🐨'];
const me = () => players.find((p) => p.id === currentId) || null;
const savePlayers = () => { store.set('players', players); store.set('currentPlayer', currentId); };
let session = null;        // { game, level, q, mistakes, last }
let locked = false;
let timers = [];

const rand = (n) => Math.floor(Math.random() * n);
const randInt = (a, b) => a + rand(b - a + 1);
const pick = (arr) => arr[rand(arr.length)];
const shuffle = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const sample = (arr, n) => shuffle(arr).slice(0, n);
const later = (fn, ms) => timers.push(setTimeout(fn, ms));
const clearTimers = () => { timers.forEach(clearTimeout); timers = []; };

function el(tag, props = {}, children = []) {
  const e = document.createElement(tag);
  Object.assign(e, props);
  for (const c of [].concat(children)) e.append(c);
  return e;
}

// pick an answer different from the previous question in this level
function fresh(gen) {
  for (let i = 0; i < 20; i++) {
    const v = gen();
    const key = JSON.stringify(v);
    if (key !== session.last) { session.last = key; return v; }
  }
  return gen();
}

// ---------- sound ----------
let ctx;
function tone(freq, dur = 0.15, when = 0, type = 'sine') {
  if (!soundOn || !voiceCfg.sfx || voiceCfg.sfxVol <= 0) return;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    const t = ctx.currentTime + when;
    g.gain.setValueAtTime(0.33 * voiceCfg.sfxVol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t); o.stop(t + dur);
  } catch {}
}
const sfxGood = () => { tone(660); tone(880, 0.2, 0.12); };
// gentle "boop boop" instead of a harsh buzzer
const sfxBad = () => { tone(330, 0.14, 0, 'sine'); tone(262, 0.2, 0.12, 'sine'); };
const sfxTap = () => tone(740, 0.05, 0, 'sine');
const buzz = (pattern) => { try { if (soundOn && navigator.vibrate) navigator.vibrate(pattern); } catch {} };
const sfxWin = () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.2, i * 0.12, 'triangle'));

let thaiVoices = [];
let thaiVoice = null;
function loadVoice() {
  if (!('speechSynthesis' in window)) return;
  thaiVoices = speechSynthesis.getVoices().filter((v) => v.lang && v.lang.toLowerCase().replace('_', '-').startsWith('th'));
  thaiVoice = thaiVoices.find((v) => v.voiceURI === voiceCfg.voiceURI) || thaiVoices[0] || null;
  if (!$('settings').classList.contains('hidden')) renderVoiceList();
}
if ('speechSynthesis' in window) { loadVoice(); speechSynthesis.onvoiceschanged = loadVoice; }
function say(text, force = false) {
  if (!soundOn || !('speechSynthesis' in window)) return;
  if (!voiceCfg.speech && !force) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'th-TH'; u.rate = voiceCfg.rate; u.pitch = voiceCfg.pitch;
    if (thaiVoice) u.voice = thaiVoice;
    speechSynthesis.speak(u);
  } catch {}
}

// ---------- UI ----------
function updateStars() {
  const p = me();
  $('stars').textContent = p ? p.score : 0;
  $('playerBtn').classList.toggle('hidden', !p);
  if (p) $('playerBtn').textContent = `${p.avatar} ${p.name}`;
  savePlayers();
}
function updateSoundBtn() { $('soundBtn').textContent = soundOn ? '🔊' : '🔇'; }

// where the child last touched, so confetti bursts from their finger
let lastTouch = { x: innerWidth / 2, y: innerHeight / 2 };
document.addEventListener('pointerdown', (e) => { lastTouch = { x: e.clientX, y: e.clientY }; }, true);

const CONFETTI_COLORS = ['#ff5c8a', '#ffb703', '#2ec4b6', '#4cc9f0', '#9b5de5', '#80ed99', '#ff8c42'];
function confetti(x, y, count = 18, { spread = 160, rain = false } = {}) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const box = el('div', { className: 'confetti' });
  for (let i = 0; i < count; i++) {
    const bit = el('i');
    const fun = rand(5) === 0;
    if (fun) bit.textContent = pick(['⭐', '🎈', '✨', '💖', '🌟']);
    else bit.style.background = pick(CONFETTI_COLORS);
    const sx = rain ? rand(innerWidth) : x, sy = rain ? -30 : y;
    const ang = Math.random() * Math.PI * 2, dist = spread * (0.4 + Math.random() * 0.8);
    bit.style.left = `${sx}px`; bit.style.top = `${sy}px`;
    bit.style.setProperty('--dx', `${rain ? randInt(-60, 60) : Math.cos(ang) * dist}px`);
    bit.style.setProperty('--dy', `${rain ? innerHeight + 60 : Math.sin(ang) * dist + 80}px`);
    bit.style.setProperty('--rot', `${randInt(-540, 540)}deg`);
    bit.style.setProperty('--t', `${rain ? 1.8 + Math.random() * 1.6 : 0.9 + Math.random() * 0.5}s`);
    if (rain) bit.style.animationDelay = `${Math.random() * 0.8}s`;
    if (fun) { bit.style.width = 'auto'; bit.style.height = 'auto'; bit.style.background = 'none'; }
    box.append(bit);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), rain ? 4500 : 1600);
}

function cheer(emoji) {
  const c = $('cheer');
  c.textContent = emoji;
  c.classList.remove('hidden');
  c.style.animation = 'none'; void c.offsetWidth; c.style.animation = '';
  setTimeout(() => c.classList.add('hidden'), 900);
}

function setPrompt(text, speakText) {
  const p = $('prompt');
  p.replaceChildren(el('span', { textContent: text }));
  if (speakText) {
    p.append(el('button', { className: 'speak', textContent: '🔈', ariaLabel: 'ฟังอีกครั้ง', onclick: () => say(speakText) }));
    say(speakText);
  }
}

function setBoard(children, cls = '') {
  const b = $('board');
  b.className = 'board ' + cls;
  b.replaceChildren(...[].concat(children));
}

function renderDots() {
  $('levelLabel').textContent = `ด่าน ${session.level} · ข้อ ${Math.min(session.q + 1, QUESTIONS)}/${QUESTIONS}`;
  $('dots').replaceChildren(...Array.from({ length: QUESTIONS }, (_, i) =>
    el('span', { textContent: '⭐', className: i < session.q ? 'done' : i === session.q ? 'now' : '' })));
}

let lastEncourage = 0;
function wrong() {
  session.mistakes++; sfxBad(); buzz([30, 60, 30]);
  // a kind nudge, but not on every single tap
  if (Date.now() - lastEncourage > 5000) {
    lastEncourage = Date.now();
    later(() => say(pick(['ลองใหม่นะ', 'เกือบแล้ว ลองอีกทีนะ', 'ไม่เป็นไร ลองใหม่จ้า'])), 250);
  }
}

// Called when a question is answered correctly. Advances the level.
function right(afterSay) {
  session.q++;
  me().score++; updateStars(); sfxGood(); buzz(40);
  $('stars').parentElement.classList.remove('bump'); void $('stars').offsetWidth;
  $('stars').parentElement.classList.add('bump');
  confetti(lastTouch.x, lastTouch.y);
  cheer(pick(['👍', '😄', '✨', '💯', '🌟', '🥰', '👏']));
  renderDots();
  later(() => {
    if (afterSay) say(afterSay);
    later(() => (session.q >= QUESTIONS ? finishLevel() : nextQuestion()), afterSay ? 700 : 0);
  }, 900);
}

// Generic multiple choice: options = [{label, value, small?, style?, node?}], answer = value
function choices(options, answer, afterSay, onGood) {
  const box = $('choices');
  const n = options.length;
  box.className = 'choices ' + (n === 2 ? 'two' : n === 3 ? 'three' : n === 6 ? 'three' : 'four');
  box.replaceChildren();
  locked = false;
  for (const o of options) {
    const b = el('button', { className: 'choice' + (o.style ? ' swatch' : '') });
    if (o.style) { b.style.background = o.style; b.ariaLabel = o.value; }
    if (o.node) b.append(o.node); else b.append(o.label ?? '');
    if (o.small) b.append(el('small', { textContent: o.small }));
    b.onclick = () => {
      if (locked) return;
      if (o.value === answer) { locked = true; b.classList.add('good'); if (onGood) onGood(); right(afterSay); }
      else { wrong(); b.classList.add('bad'); setTimeout(() => b.classList.remove('bad'), 450); }
    };
    box.append(b);
  }
}

// ---------- data ----------
const ITEMS = ['🍎', '🍌', '🍓', '🍊', '🍉', '🍇', '🐶', '🐱', '🐟', '🚗', '🎈', '⭐', '🐤', '🌸'];
const THAI_NUM = ['ศูนย์', 'หนึ่ง', 'สอง', 'สาม', 'สี่', 'ห้า', 'หก', 'เจ็ด', 'แปด', 'เก้า', 'สิบ',
  'สิบเอ็ด', 'สิบสอง', 'สิบสาม', 'สิบสี่', 'สิบห้า', 'สิบหก', 'สิบเจ็ด', 'สิบแปด', 'สิบเก้า', 'ยี่สิบ'];

// answer + distractors near the answer
function numberOptions(ans, count, min = 1, max = 20, spread = 3) {
  const set = new Set([ans]);
  let tries = 0;
  while (set.size < count && tries++ < 200) {
    const v = ans + randInt(-spread, spread);
    if (v >= min && v <= max) set.add(v);
  }
  for (let v = min; set.size < count; v++) set.add(v);
  return shuffle([...set]).map((n) => ({ label: String(n), value: n }));
}

const COLORS = [
  ['แดง', '#ff3b3b'], ['เขียว', '#2ecc40'], ['น้ำเงิน', '#1e6fff'], ['เหลือง', '#ffd400'],
  ['ส้ม', '#ff8c1a'], ['ม่วง', '#9b4dff'], ['ชมพู', '#ff7ac0'], ['น้ำตาล', '#8b5a2b'],
  ['ดำ', '#222222'], ['ขาว', '#ffffff'],
];
const COLOR_OBJECTS = [
  ['🍌', 'กล้วย', 'เหลือง'], ['🍎', 'แอปเปิ้ล', 'แดง'], ['🥦', 'บรอกโคลี', 'เขียว'], ['🍆', 'มะเขือ', 'ม่วง'],
  ['🥕', 'แครอท', 'ส้ม'], ['🐷', 'หมู', 'ชมพู'], ['🐻', 'หมี', 'น้ำตาล'], ['☁️', 'เมฆ', 'ขาว'],
  ['🍓', 'สตรอว์เบอร์รี', 'แดง'], ['🌽', 'ข้าวโพด', 'เหลือง'], ['🍇', 'องุ่น', 'ม่วง'], ['🐸', 'กบ', 'เขียว'],
  ['🍊', 'ส้ม', 'ส้ม'], ['🎱', 'ลูกบอล', 'ดำ'], ['🥥', 'มะพร้าว', 'น้ำตาล'], ['💙', 'หัวใจ', 'น้ำเงิน'],
];

// regular polygon points in a 100x100 box
function poly(n, r = 42, rot = -90, inner = 0) {
  const pts = [];
  const total = inner ? n * 2 : n;
  for (let i = 0; i < total; i++) {
    const rr = inner && i % 2 ? inner : r;
    const a = ((rot + (360 / total) * i) * Math.PI) / 180;
    pts.push(`${(50 + rr * Math.cos(a)).toFixed(1)},${(50 + rr * Math.sin(a)).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(' ')}"/>`;
}
const SHAPES = [
  ['วงกลม', '<circle cx="50" cy="50" r="42"/>'],
  ['สามเหลี่ยม', '<polygon points="50,8 93,86 7,86"/>'],
  ['สี่เหลี่ยมจัตุรัส', '<rect x="12" y="12" width="76" height="76"/>'],
  ['ดาว', poly(5, 46, -90, 19)],
  ['หัวใจ', '<path d="M50 88 C12 60 4 34 22 20 C36 9 50 20 50 32 C50 20 64 9 78 20 C96 34 88 60 50 88Z"/>'],
  ['สี่เหลี่ยมผืนผ้า', '<rect x="4" y="27" width="92" height="46"/>'],
  ['วงรี', '<ellipse cx="50" cy="50" rx="46" ry="28"/>'],
  ['ข้าวหลามตัด', '<polygon points="50,4 84,50 50,96 16,50"/>'],
  ['ห้าเหลี่ยม', poly(5)],
  ['หกเหลี่ยม', poly(6, 44, 0)],
];
const SHAPE_COLORS = ['#ff5a5a', '#1e88ff', '#2ecc40', '#ffb300', '#9b4dff', '#ff7ac0', '#ff8c1a'];
function shapeSvg(name, color, rotate = 0, cls = '') {
  const s = SHAPES.find(([n]) => n === name)[1];
  const span = el('span');
  span.innerHTML = `<svg class="${cls}" viewBox="0 0 100 100" fill="${color}" aria-label="${name}">` +
    `<g transform="rotate(${rotate} 50 50)">${s}</g></svg>`;
  return span.firstChild;
}

const THAI = [
  ['ก', 'ไก่', '🐔'], ['ข', 'ไข่', '🥚'], ['ค', 'ควาย', '🐃'], ['ฆ', 'ระฆัง', '🔔'], ['ง', 'งู', '🐍'],
  ['จ', 'จาน', '🍽️'], ['ช', 'ช้าง', '🐘'], ['ซ', 'โซ่', '⛓️'], ['ญ', 'หญิง', '👩'], ['ด', 'เด็ก', '🧒'],
  ['ต', 'เต่า', '🐢'], ['ถ', 'ถุง', '🛍️'], ['ท', 'ทหาร', '💂'], ['ธ', 'ธง', '🚩'], ['น', 'หนู', '🐭'],
  ['บ', 'ใบไม้', '🍃'], ['ป', 'ปลา', '🐟'], ['ผ', 'ผึ้ง', '🐝'], ['ฟ', 'ฟัน', '🦷'], ['ภ', 'สำเภา', '⛵'],
  ['ม', 'ม้า', '🐴'], ['ย', 'ยักษ์', '👹'], ['ร', 'เรือ', '🚤'], ['ล', 'ลิง', '🐒'], ['ว', 'แหวน', '💍'],
  ['ษ', 'ฤๅษี', '🧙'], ['ส', 'เสือ', '🐯'], ['ห', 'หีบ', '📦'], ['ฬ', 'จุฬา', '🪁'], ['อ', 'อ่าง', '🛁'],
  ['ฮ', 'นกฮูก', '🦉'],
];

// ---------- age groups ----------
const AGES = {
  small: { icon: '🧸', label: '3–6 ขวบ', say: 'สามถึงหกขวบ' },
  big: { icon: '🎒', label: '7–10 ขวบ', say: 'เจ็ดถึงสิบขวบ' },
};
const age = () => (me() && me().age) || 'small';
const lvl = (g, lv) => g.levels[age()][lv - 1];
const titleOf = (name) => { const g = games[name]; return (g.titles && g.titles[age()]) || g.title; };
const iconOf = (name) => { const g = games[name]; return (g.icons && g.icons[age()]) || g.icon; };

// Thai number words up to 100
function thaiNum(n) {
  if (n <= 20) return THAI_NUM[n];
  if (n === 100) return 'หนึ่งร้อย';
  const t = Math.floor(n / 10), o = n % 10;
  const tens = t === 2 ? 'ยี่สิบ' : `${THAI_NUM[t]}สิบ`;
  return tens + (o === 0 ? '' : o === 1 ? 'เอ็ด' : THAI_NUM[o]);
}
// answer + distractors made from offsets (good for bigger numbers)
function offsetOptions(ans, deltas, count = 4, min = 0) {
  const set = new Set([ans]);
  for (const d of shuffle(deltas)) { if (set.size >= count) break; if (ans + d >= min) set.add(ans + d); }
  for (let k = 1; set.size < count; k++) set.add(ans + k);
  return shuffle([...set]).map((n) => ({ label: String(n), value: n }));
}
const wordOpt = (text) => el('span', { className: 'word-opt', textContent: text });

const COLOR_HEX = Object.fromEntries([...COLORS, ['เทา', '#9e9e9e']]);
const COLOR_MIX = [['แดง', 'เหลือง', 'ส้ม'], ['เหลือง', 'น้ำเงิน', 'เขียว'], ['แดง', 'น้ำเงิน', 'ม่วง'], ['แดง', 'ขาว', 'ชมพู'], ['ดำ', 'ขาว', 'เทา']];
const swatch = (name) => { const s = el('span', { className: 'swatch-dot', ariaLabel: name }); s.style.background = COLOR_HEX[name]; return s; };
const POLYS = [['สามเหลี่ยม', 3], ['สี่เหลี่ยมจัตุรัส', 4], ['สี่เหลี่ยมผืนผ้า', 4], ['ข้าวหลามตัด', 4], ['ห้าเหลี่ยม', 5], ['หกเหลี่ยม', 6]];

// words for 7-10 reading: [picture, word]; first consonant found automatically
const THAI_WORDS = [
  ['🐱', 'แมว'], ['🐟', 'ปลา'], ['🐘', 'ช้าง'], ['🐔', 'ไก่'], ['🦆', 'เป็ด'], ['🐢', 'เต่า'], ['🐍', 'งู'],
  ['🐄', 'วัว'], ['🐸', 'กบ'], ['🦀', 'ปู'], ['🐝', 'ผึ้ง'], ['🌳', 'ต้นไม้'], ['🏠', 'บ้าน'], ['🚗', 'รถ'],
  ['⛵', 'เรือ'], ['🌸', 'ดอกไม้'], ['🍌', 'กล้วย'], ['🥚', 'ไข่'], ['🦷', 'ฟัน'], ['🐒', 'ลิง'], ['🐯', 'เสือ'],
  ['🐴', 'ม้า'], ['🍚', 'ข้าว'], ['💧', 'น้ำ'], ['🔥', 'ไฟ'], ['🐜', 'มด'], ['🦐', 'กุ้ง'], ['🐦', 'นก'],
  ['🍉', 'แตงโม'], ['🪑', 'เก้าอี้'], ['☂️', 'ร่ม'], ['🕯️', 'เทียน'], ['🐑', 'แกะ'], ['🐊', 'จระเข้'],
  ['🍽️', 'จาน'], ['🎈', 'ลูกโป่ง'], ['👀', 'ตา'], ['⭐', 'ดาว'], ['🧦', 'ถุงเท้า'], ['🐃', 'ควาย'], ['🔔', 'ระฆัง'],
];
const isConsonant = (ch) => ch >= 'ก' && ch <= 'ฮ';
const firstConsonantIndex = (w) => [...w].findIndex(isConsonant);
const CONSONANTS = 'กขคงจฉชซดตถทธนบปผฝพฟภมยรลวศษสหอฮ';
// look-alike letters, used to make tricky wrong answers
const LOOKALIKE = {
  ก: 'ถภฦ', ข: 'ชซฃ', ค: 'ดตศ', ง: 'จฉ', จ: 'งฉ', ช: 'ซข', ซ: 'ชข', ด: 'ตคศ', ต: 'ดถค', ถ: 'ภตก',
  ท: 'หพฑ', น: 'มหบ', บ: 'ปษน', ป: 'บผษ', ผ: 'ฝพป', พ: 'ผฟฬ', ฟ: 'พฝผ', ม: 'นทฆ', ร: 'ธวฐ', ล: 'สฉศ',
  ว: 'รอธ', ส: 'ลศฉ', ห: 'ทนพ', อ: 'ฮวอ', ฮ: 'อฬ', ย: 'ฆบป',
};
function lookalikes(ch, count) {
  const out = [...new Set([...(LOOKALIKE[ch] || '')].filter((c) => c !== ch))];
  for (const c of shuffle([...CONSONANTS])) { if (out.length >= count) break; if (c !== ch && !out.includes(c)) out.push(c); }
  return out.slice(0, count);
}

// ---------- games ----------
// Each game has levels.small / levels.big (5 each); `d` is the level description.
const games = {
  count: {
    title: 'นับเลข', icon: '🍎', titles: { big: 'นับเลขเยอะ ๆ' }, icons: { big: '💯' },
    levels: {
      small: [
        { d: '1–3', r: [1, 3], o: 3 }, { d: '1–5', r: [1, 5], o: 3 }, { d: '1–7', r: [1, 7], o: 3 },
        { d: '1–10', r: [1, 10], o: 4 }, { d: 'นับเฉพาะที่บอก', r: [2, 8], o: 4, mix: true },
      ],
      big: [
        { d: '11–20', r: [11, 20], o: 4 }, { d: 'นับเฉพาะที่บอก 10–20', r: [10, 20], o: 4, mix: true },
        { d: 'สิบและหน่วย ถึง 50', r: [21, 50], tens: true }, { d: 'สิบและหน่วย ถึง 99', r: [51, 99], tens: true },
        { d: 'นับทีละ 2, 5, 10', skip: true },
      ],
    },
    round(lv) {
      const L = lvl(this, lv);
      if (L.skip) {
        const { step, start, mi } = fresh(() => ({ step: pick([2, 5, 10]), start: randInt(0, 4), mi: randInt(1, 4) }));
        const seq = Array.from({ length: 5 }, (_, i) => (start + i) * step);
        const ans = seq[mi];
        setPrompt('เลขที่หายไปคือ?', `นับทีละ${THAI_NUM[step]} เลขที่หายไปคืออะไร`);
        setBoard(seq.map((v, i) => el('span', { className: 'seqnum' + (i === mi ? ' miss' : ''), textContent: i === mi ? '?' : v })));
        choices(offsetOptions(ans, [step, -step, 1, -1, step * 2]), ans, `นับทีละ${THAI_NUM[step]} ${seq.map(thaiNum).join(' ')}`);
        return;
      }
      const n = fresh(() => randInt(...L.r));
      const item = pick(ITEMS);
      if (L.tens) {
        const t = Math.floor(n / 10), o = n % 10;
        setPrompt('มีทั้งหมดกี่อัน?', 'แท่งหนึ่งมีสิบอัน มีทั้งหมดกี่อัน');
        const bars = Array.from({ length: t }, () => el('span', { className: 'ten' }, Array.from({ length: 10 }, () => el('i', { textContent: item }))));
        const ones = el('span', { className: 'ones' }, Array.from({ length: o }, () => el('i', { textContent: item })));
        setBoard([...bars, ones], 'tens-board');
        choices(offsetOptions(n, [10, -10, 1, -1, 11, -9]), n, thaiNum(n));
        return;
      }
      let cells = Array.from({ length: n }, () => item);
      if (L.mix) {
        const other = pick(ITEMS.filter((x) => x !== item));
        cells = shuffle([...cells, ...Array.from({ length: randInt(3, 7) }, () => other)]);
        setPrompt(`นับเฉพาะ ${item} มีกี่อัน?`, 'นับเฉพาะอันที่บอกนะ มีกี่อัน');
      } else {
        setPrompt('มีกี่อัน?', 'นับดูสิ มีกี่อัน');
      }
      setBoard(cells.map((c) => el('span', { textContent: c })), cells.length > 10 ? 'small' : '');
      choices(numberOptions(n, L.o, 1, 30, n <= 5 ? 2 : 3), n, thaiNum(n));
    },
  },

  math: {
    title: 'บวกลบเลข', icon: '➕', titles: { big: 'คณิตคิดเร็ว' }, icons: { big: '✖️' },
    levels: {
      small: [
        { d: 'บวก ไม่เกิน 3', op: '+', max: 3, pics: true, o: 3 }, { d: 'บวก ไม่เกิน 5', op: '+', max: 5, pics: true, o: 3 },
        { d: 'บวก ไม่เกิน 10', op: '+', max: 10, pics: true }, { d: 'ลบ ไม่เกิน 5', op: '-', max: 5, pics: true },
        { d: 'ลบ ไม่เกิน 10', op: '-', max: 10, pics: true },
      ],
      big: [
        { d: 'บวก/ลบ ไม่เกิน 20', ops: '+-', max: 20 }, { d: 'บวกเลข 2 หลัก', op: '+', max: 99 },
        { d: 'ลบเลข 2 หลัก', op: '-', max: 99 }, { d: 'คูณ แม่ 2–5', op: '×', tables: [2, 5] },
        { d: 'คูณ/หาร แม่ 2–9', ops: '×÷', tables: [2, 9] },
      ],
    },
    round(lv) {
      const L = lvl(this, lv);
      const { a, b, op } = fresh(() => {
        const op = L.ops ? pick([...L.ops]) : L.op;
        if (op === '×') { const t = randInt(...L.tables), m = randInt(1, 10); return rand(2) ? { a: t, b: m, op } : { a: m, b: t, op }; }
        if (op === '÷') { const t = randInt(...L.tables), m = randInt(1, 10); return { a: t * m, b: t, op }; }
        if (op === '+') {
          if (L.max > 20) { const a = randInt(10, 89); return { a, b: randInt(10, 99 - a), op }; }
          const a = randInt(1, L.max - 1); return { a, b: randInt(1, L.max - a), op };
        }
        if (L.max > 20) { const a = randInt(20, 99); return { a, b: randInt(10, a - 1), op }; }
        const a = randInt(2, L.max); return { a, b: randInt(1, a - 1), op };
      });
      const ans = { '+': a + b, '-': a - b, '×': a * b, '÷': a / b }[op];
      const sym = { '+': '+', '-': '−', '×': '×', '÷': '÷' }[op];
      const word = { '+': 'บวก', '-': 'ลบ', '×': 'คูณ', '÷': 'หาร' }[op];
      const spoken = `${thaiNum(a)} ${word} ${thaiNum(b)}`;
      setPrompt(`${a} ${sym} ${b} = ?`, `${spoken} ได้เท่าไร`);
      if (L.pics) {
        const item = pick(ITEMS);
        const group = (k) => el('span', { textContent: item.repeat(k) });
        setBoard([group(a), el('span', { className: 'eq', textContent: sym }), group(b)], a + b > 8 ? 'small' : '');
      } else {
        setBoard(el('span', { className: 'huge eqn', textContent: `${a}${sym}${b}` }));
      }
      const opts = ans <= 20 && !'×÷'.includes(op)
        ? numberOptions(ans, L.o || 4, 0, 20, 3)
        : offsetOptions(ans, op === '×' || op === '÷' ? [1, -1, 2, -2, b, -b, a] : [1, -1, 2, -2, 10, -10, 9, 11]);
      choices(opts, ans, `${spoken} ได้ ${thaiNum(ans)}`);
    },
  },

  memory: {
    title: 'จับคู่ภาพ', icon: '🃏',
    pools: {
      fruit: ['🍎', '🍌', '🍇', '🍉', '🍓', '🍊', '🍍'],
      animal: ['🐶', '🐱', '🐰', '🐼', '🦁', '🐸', '🐵', '🐧'],
      vehicle: ['🚗', '🚌', '🚲', '✈️', '🚀', '🚂', '🚁', '⛵'],
      face: ['😀', '😃', '😄', '😁', '😆', '😊', '🙂'],
      dot: ['🔴', '🟠', '🟡', '🟢', '🔵', '🟣', '🟤'],
    },
    levels: {
      small: [
        { d: 'ผลไม้ ดูก่อน 4 วิ', pool: 'fruit', pv: 4000 }, { d: 'สัตว์ ดูก่อน 3 วิ', pool: 'animal', pv: 3000 },
        { d: 'ยานพาหนะ ดูก่อน 2 วิ', pool: 'vehicle', pv: 2000 }, { d: 'สัตว์ ดูก่อน 1 วิ', pool: 'animal', pv: 1000 },
        { d: 'ผลไม้ จำเอง', pool: 'fruit', pv: 0 },
      ],
      big: [
        { d: 'สัตว์ จำเอง', pool: 'animal', pv: 0 }, { d: 'หน้ายิ้มคล้ายกัน', pool: 'face', pv: 0 },
        { d: 'วงกลมสี', pool: 'dot', pv: 0 }, { d: 'จับคู่ภาพกับคำ', kind: 'words', pv: 0 },
        { d: 'จับคู่โจทย์กับคำตอบ', kind: 'math', pv: 0 },
      ],
    },
    // one board per level: 5 pairs, each pair = one question
    round(lv) {
      const L = lvl(this, lv);
      let pairs; // [[cardA, cardB], ...] with { face, txt }
      if (L.kind === 'words') {
        pairs = sample(THAI_WORDS, QUESTIONS).map(([e, w]) => [{ face: e }, { face: w, txt: true }]);
        setPrompt('จับคู่ภาพกับคำ', 'จับคู่ภาพกับคำให้ถูกนะ');
      } else if (L.kind === 'math') {
        const used = new Set(); pairs = [];
        while (pairs.length < QUESTIONS) {
          const a = randInt(2, 9), b = randInt(2, 9), mul = rand(2), ans = mul ? a * b : a + b;
          if (used.has(ans)) continue;
          used.add(ans);
          pairs.push([{ face: `${a}${mul ? '×' : '+'}${b}`, txt: true }, { face: String(ans), txt: true }]);
        }
        setPrompt('จับคู่โจทย์กับคำตอบ', 'จับคู่โจทย์กับคำตอบให้ถูกนะ');
      } else {
        pairs = sample(this.pools[L.pool], QUESTIONS).map((e) => [{ face: e }, { face: e }]);
        setPrompt('หาภาพที่เหมือนกัน', 'หาภาพที่เหมือนกันให้ครบห้าคู่นะ');
      }
      $('choices').replaceChildren();
      const preview = L.pv;
      const cards = shuffle(pairs.flatMap(([x, y], key) => [{ ...x, key }, { ...y, key }]));
      const grid = el('div', { className: 'memory five' });
      let first = null, busy = preview > 0;
      const btns = cards.map((card) => {
        const c = el('button', { className: 'mcard' + (preview ? ' open' : ''), ariaLabel: 'การ์ด' }, [
          el('span', { className: 'back', textContent: '?' }),
          el('span', { className: 'face' + (card.txt ? ' txt' : ''), textContent: card.face }),
        ]);
        c.dataset.face = card.face;
        c.dataset.key = card.key;
        c.onclick = () => {
          if (busy || c === first || c.classList.contains('done')) return;
          c.classList.add('open'); tone(520, 0.08);
          if (!first) { first = c; return; }
          if (first.dataset.key === c.dataset.key) {
            first.classList.add('done'); c.classList.add('done'); first = null;
            busy = session.q + 1 >= QUESTIONS;
            right();
          } else {
            wrong(); busy = true; const f = first; first = null;
            later(() => { f.classList.remove('open'); c.classList.remove('open'); busy = false; }, 900);
          }
        };
        grid.append(c);
        return c;
      });
      if (preview) later(() => { btns.forEach((b) => b.classList.remove('open')); busy = false; }, preview);
      setBoard(grid);
    },
  },

  color: {
    title: 'ทายสี', icon: '🎨', titles: { big: 'สีและคำ' }, icons: { big: '🖌️' },
    levels: {
      small: [
        { d: '3 สี 2 ตัวเลือก', pool: 3, n: 2 }, { d: '4 สี 3 ตัวเลือก', pool: 4, n: 3 }, { d: '6 สี', pool: 6, n: 4 },
        { d: '10 สี', pool: 10, n: 4 }, { d: 'ของสิ่งนี้สีอะไร', kind: 'obj', n: 4 },
      ],
      big: [
        { d: 'ของสิ่งนี้สีอะไร 6 ตัวเลือก', kind: 'obj', n: 6 }, { d: 'ผสมสี', kind: 'mix', n: 4 },
        { d: 'อ่านชื่อสี', kind: 'read', n: 4 }, { d: 'สีของตัวหนังสือ', kind: 'stroop', n: 4 },
        { d: 'สีของตัวหนังสือ 6 ตัวเลือก', kind: 'stroop', n: 6 },
      ],
    },
    round(lv) {
      const L = lvl(this, lv);
      const pickOpts = (ans, pool, n, also = []) => shuffle([ans, ...also, ...sample(pool.filter((x) => x !== ans && !also.includes(x)), n - 1 - also.length)]);
      const asSwatches = (names) => names.map((x) => ({ value: x, style: COLOR_HEX[x] }));
      const names = COLORS.map(([n]) => n);
      if (L.kind === 'obj') {
        const [emoji, thing, colorName] = fresh(() => pick(COLOR_OBJECTS));
        setPrompt(`${thing}สีอะไร?`, `${thing}สีอะไร`);
        setBoard(el('span', { className: 'huge', textContent: emoji }));
        choices(asSwatches(pickOpts(colorName, names, L.n)), colorName, `${thing}สี${colorName}`);
      } else if (L.kind === 'mix') {
        const [a, b, mixed] = fresh(() => pick(COLOR_MIX));
        setPrompt(`สี${a} ผสม สี${b} ได้สีอะไร?`, `สี${a} ผสมกับสี${b} ได้สีอะไร`);
        setBoard([swatch(a), el('span', { className: 'eq', textContent: '+' }), swatch(b), el('span', { className: 'eq', textContent: '=' }), el('span', { className: 'eq', textContent: '❓' })]);
        choices(asSwatches(pickOpts(mixed, [...names, 'เทา'], L.n, [a])), mixed, `สี${a} ผสมสี${b} ได้สี${mixed}`);
      } else if (L.kind === 'read') {
        const name = fresh(() => pick(names));
        setPrompt('อ่านแล้วแตะสีให้ถูก', 'อ่านคำแล้วแตะสีให้ถูกนะ');
        setBoard(el('span', { className: 'huge color-word', textContent: `สี${name}` }));
        choices(asSwatches(pickOpts(name, names, L.n)), name, `สี${name}`);
      } else if (L.kind === 'stroop') {
        const inkable = names.filter((x) => x !== 'ขาว');
        const { word, ink } = fresh(() => { const word = pick(inkable); return { word, ink: pick(inkable.filter((x) => x !== word)) }; });
        setPrompt('แตะสีของตัวหนังสือ (ไม่ใช่คำที่อ่าน)', 'ดูสีของตัวหนังสือนะ ไม่ใช่คำที่อ่าน');
        const w = el('span', { className: 'huge color-word stroop', textContent: word });
        w.style.color = COLOR_HEX[ink];
        setBoard(w);
        choices(asSwatches(pickOpts(ink, inkable, L.n, [word])), ink, `ตัวหนังสือสี${ink}`);
      } else {
        const pool = names.slice(0, L.pool);
        const name = fresh(() => pick(pool));
        setPrompt(`แตะสี${name}`, `แตะสี${name}`);
        setBoard(el('span', { className: 'huge', textContent: '🎨' }));
        choices(asSwatches(pickOpts(name, pool, L.n)), name, `สี${name}`);
      }
    },
  },

  shape: {
    title: 'รูปทรง', icon: '🔺', titles: { big: 'เรขาคณิต' }, icons: { big: '📐' },
    levels: {
      small: [
        { d: '2 ตัวเลือก', pool: 3, n: 2, same: true }, { d: '3 รูปทรง', pool: 3, n: 3, same: true },
        { d: '5 รูปทรง', pool: 5, n: 3 }, { d: '7 รูปทรง', pool: 7, n: 4 }, { d: '10 รูปทรง', pool: 10, n: 4 },
      ],
      big: [
        { d: 'รูปนี้มีกี่ด้าน', kind: 'sides' }, { d: 'อ่านชื่อแล้วหารูป', kind: 'read', n: 4 },
        { d: 'ดูรูปแล้วเลือกชื่อ', kind: 'name', n: 4 }, { d: 'รูปไหนมีกี่ด้าน', kind: 'which' },
        { d: 'สีและมุมหลอกตา 6 ตัวเลือก', pool: 10, n: 6, rot: true },
      ],
    },
    round(lv) {
      const L = lvl(this, lv);
      const all = SHAPES.map(([n]) => n);
      const big = (name) => shapeSvg(name, pick(SHAPE_COLORS), 0, 'shape');
      if (L.kind === 'sides') {
        const [name, sides] = fresh(() => pick(POLYS));
        setPrompt('รูปนี้มีกี่ด้าน?', 'รูปนี้มีกี่ด้าน');
        setBoard(big(name));
        choices([3, 4, 5, 6].map((s) => ({ label: String(s), value: s })), sides, `${name} มี ${THAI_NUM[sides]} ด้าน`);
        return;
      }
      if (L.kind === 'which') {
        const target = fresh(() => pick([3, 4, 5, 6]));
        const opts = shuffle([3, 4, 5, 6].map((s) => pick(POLYS.filter(([, k]) => k === s))[0]));
        const answer = opts.find((n) => POLYS.find(([x]) => x === n)[1] === target);
        setPrompt(`รูปไหนมี ${target} ด้าน?`, `รูปไหนมี ${THAI_NUM[target]} ด้าน`);
        setBoard(el('span', { className: 'huge', textContent: '📐' }));
        choices(opts.map((x) => ({ value: x, node: shapeSvg(x, pick(SHAPE_COLORS)) })), answer, `${answer} มี ${THAI_NUM[target]} ด้าน`);
        return;
      }
      const pool = L.pool ? all.slice(0, L.pool) : all;
      const name = fresh(() => pick(pool));
      const opts = shuffle([name, ...sample(pool.filter((x) => x !== name), L.n - 1)]);
      if (L.kind === 'name') {
        setPrompt('รูปนี้ชื่ออะไร?', 'รูปนี้ชื่ออะไร');
        setBoard(big(name));
        choices(opts.map((x) => ({ value: x, node: wordOpt(x) })), name, `รูป${name}`);
        return;
      }
      if (L.kind === 'read') setPrompt(`แตะรูป${name}`, 'อ่านแล้วแตะรูปให้ถูกนะ');
      else setPrompt(`รูป${name} อยู่ไหน?`, `รูป${name} อยู่ไหน`);
      setBoard(el('span', { className: 'huge', textContent: '🔍' }));
      const sameColor = L.same ? pick(SHAPE_COLORS) : null;
      choices(opts.map((x) => ({
        value: x,
        node: shapeSvg(x, sameColor || pick(SHAPE_COLORS), L.rot ? pick([0, 15, 30, 45, 90]) : 0),
      })), name, `รูป${name}`);
    },
  },

  thai: {
    title: 'ก ไก่ - ฮ นกฮูก', icon: 'ก', titles: { big: 'อ่าน-สะกดคำ' }, icons: { big: '📖' },
    levels: {
      small: [
        { d: 'ก – ซ', slice: [0, 8], n: 3 }, { d: 'ญ – น', slice: [8, 15], n: 3 }, { d: 'บ – ภ', slice: [15, 20], n: 4 },
        { d: 'ม – ฮ', slice: [20, 31], n: 4 }, { d: 'ดูภาพ หาตัวอักษร', slice: [0, 31], n: 4, reverse: true },
      ],
      big: [
        { d: 'ดูภาพ หาพยัญชนะต้น', kind: 'letter' }, { d: 'อ่านคำ เลือกภาพ', kind: 'readpic' },
        { d: 'ดูภาพ เลือกคำ', kind: 'picword' }, { d: 'เติมพยัญชนะที่หายไป', kind: 'blank' },
        { d: 'คำไหนสะกดถูก', kind: 'spell' },
      ],
    },
    round(lv) {
      const L = lvl(this, lv);
      if (L.kind) return this.bigRound(L);
      const pool = THAI.slice(...L.slice);
      const [ch, word, emoji] = fresh(() => pick(pool));
      // distractors: prefer the same group, fall back to the whole alphabet
      const others = sample(pool.filter(([c]) => c !== ch), L.n - 1);
      while (others.length < L.n - 1) {
        const x = pick(THAI);
        if (x[0] !== ch && !others.includes(x)) others.push(x);
      }
      const opts = shuffle([[ch, word, emoji], ...others]);
      if (L.reverse) {
        setPrompt(`${word} ... ตัวอะไร?`, `${word} ตัวอะไรเอ่ย`);
        setBoard(el('span', { className: 'huge', textContent: emoji }));
        choices(opts.map(([c]) => ({ label: c, value: c })), ch, `${ch} ${word}`);
      } else {
        setPrompt(`${ch} ... อะไรนะ?`, `${ch} อะไรเอ่ย`);
        setBoard(el('span', { className: 'huge', textContent: ch }));
        choices(opts.map(([, w, e]) => ({ label: e, small: w, value: w })), word, `${ch} ${word}`);
      }
    },
    bigRound(L) {
      const [emoji, word] = fresh(() => pick(THAI_WORDS));
      const fi = firstConsonantIndex(word);
      const fc = [...word][fi];
      const otherWords = sample(THAI_WORDS.filter(([, w]) => w !== word), 3);
      if (L.kind === 'letter') {
        setPrompt('ขึ้นต้นด้วยพยัญชนะตัวอะไร?', `${word} ขึ้นต้นด้วยพยัญชนะตัวอะไร`);
        setBoard(el('span', { className: 'huge', textContent: emoji }));
        choices(shuffle([fc, ...lookalikes(fc, 3)]).map((c) => ({ label: c, value: c })), fc, `${word} ขึ้นต้นด้วย ${fc}`);
      } else if (L.kind === 'readpic') {
        setPrompt('อ่านคำแล้วเลือกภาพ', 'อ่านคำแล้วเลือกภาพให้ถูกนะ');
        setBoard(el('span', { className: 'huge read-word', textContent: word }));
        choices(shuffle([[emoji, word], ...otherWords]).map(([e, w]) => ({ label: e, value: w })), word, word);
      } else if (L.kind === 'picword') {
        setPrompt('ภาพนี้คือคำว่าอะไร?', 'ภาพนี้คือคำว่าอะไร');
        setBoard(el('span', { className: 'huge', textContent: emoji }));
        choices(shuffle([word, ...otherWords.map(([, w]) => w)]).map((w) => ({ value: w, node: wordOpt(w) })), word, word);
      } else if (L.kind === 'blank') {
        const chars = [...word]; chars[fi] = '_';
        setPrompt('เติมพยัญชนะที่หายไป', 'เติมพยัญชนะที่หายไปนะ');
        setBoard([el('span', { className: 'huge', textContent: emoji }), el('span', { className: 'huge read-word', textContent: chars.join('') })]);
        choices(shuffle([fc, ...lookalikes(fc, 3)]).map((c) => ({ label: c, value: c })), fc, word);
      } else {
        const wrongs = lookalikes(fc, 3).map((c) => { const ch = [...word]; ch[fi] = c; return ch.join(''); });
        setPrompt('คำไหนสะกดถูก?', 'คำไหนสะกดถูก');
        setBoard(el('span', { className: 'huge', textContent: emoji }));
        choices(shuffle([word, ...wrongs]).map((w) => ({ value: w, node: wordOpt(w) })), word, word);
      }
    },
  },
};

// ---------- sliding puzzle (3x3) ----------
const PICTURES = [
  { main: '🐶', bg: '#bde0fe', deco: ['☀️', '☁️', '🌼', '🦴'] },
  { main: '🐱', bg: '#ffd6e0', deco: ['🌙', '⭐', '🧶', '🐟'] },
  { main: '🦁', bg: '#ffe8a3', deco: ['☀️', '🌴', '🌿', '🍖'] },
  { main: '🐼', bg: '#d8f3dc', deco: ['🎋', '☁️', '🍃', '🌱'] },
  { main: '🐸', bg: '#c7f0ff', deco: ['🌧️', '🦋', '🪷', '💧'] },
  { main: '🦄', bg: '#e9d5ff', deco: ['🌈', '✨', '🌸', '💖'] },
  { main: '🐵', bg: '#ffe0c2', deco: ['🌳', '☀️', '🍌', '🍃'] },
  { main: '🚀', bg: '#1d2b53', deco: ['🌙', '⭐', '🪐', '✨'] },
  { main: '🐢', bg: '#a8e6cf', deco: ['☀️', '🐚', '🌊', '🦀'] },
  { main: '🍉', bg: '#fff3b0', deco: ['☀️', '🍓', '🍒', '🍋'] },
];
const BANDS = ['#ffffff55', '#00000014', '#ffffff33'];
// picture artwork drawn in a 300x300 box (shared by slide and jigsaw)
function picInner(pic) {
  const [a, b, c, d] = pic.deco;
  return `<rect width="300" height="300" fill="${pic.bg}"/>` +
    BANDS.map((f, i) => `<rect y="${i * 100}" width="300" height="100" fill="${f}"/>`).join('') +
    `<circle cx="150" cy="160" r="92" fill="#ffffff66"/>` +
    `<g font-size="56" text-anchor="middle" dominant-baseline="central">` +
    `<text x="50" y="50">${a}</text><text x="250" y="50">${b}</text>` +
    `<text x="50" y="250">${c}</text><text x="250" y="250">${d}</text></g>` +
    `<text x="150" y="158" font-size="150" text-anchor="middle" dominant-baseline="central">${pic.main}</text>`;
}
function svgNode(markup) {
  const span = el('span');
  span.innerHTML = markup;
  return span.firstChild;
}
function pictureSvg(pic, viewBox = '0 0 300 300') {
  return svgNode(`<svg viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg">${picInner(pic)}</svg>`);
}
const neighbors = (p) => {
  const r = Math.floor(p / 3), c = p % 3, out = [];
  if (r > 0) out.push(p - 3); if (r < 2) out.push(p + 3);
  if (c > 0) out.push(p - 1); if (c < 2) out.push(p + 1);
  return out;
};

games.slide = {
  title: 'สไลด์ภาพ', icon: '🔢',
  levels: {
    small: [
      { d: 'เลื่อน 2 ที มีเลขช่วย', depth: 2, nums: true }, { d: 'เลื่อน 3 ที มีเลขช่วย', depth: 3, nums: true },
      { d: 'เลื่อน 5 ที มีเลขช่วย', depth: 5, nums: true }, { d: 'เลื่อน 8 ที มีเลขช่วย', depth: 8, nums: true },
      { d: 'เลื่อน 12 ที มีเลขช่วย', depth: 12, nums: true },
    ],
    big: [
      { d: 'เลื่อน 12 ที ไม่มีเลข', depth: 12 }, { d: 'เลื่อน 18 ที ไม่มีเลข', depth: 18 },
      { d: 'เลื่อน 25 ที ไม่มีเลข', depth: 25 }, { d: 'สลับมั่ว ไม่มีเลข', depth: 40 },
      { d: 'สลับมั่วมาก ไม่มีเลข', depth: 100 },
    ],
  },
  round(lv) {
    const L = lvl(this, lv);
    const depth = L.depth;
    const showNums = !!L.nums;
    const pic = fresh(() => pick(PICTURES));
    // tiles[pos] = tile id (0..7), 8 = blank; solved when tiles[i] === i
    let tiles, blank;
    do {
      tiles = [0, 1, 2, 3, 4, 5, 6, 7, 8]; blank = 8;
      let prev = -1;
      for (let k = 0; k < depth; k++) {
        const n = pick(neighbors(blank).filter((x) => x !== prev));
        [tiles[blank], tiles[n]] = [tiles[n], tiles[blank]];
        prev = blank; blank = n;
      }
    } while (tiles.every((t, i) => t === i));

    const preview = el('span', { className: 'preview' }, pictureSvg(pic));
    $('prompt').replaceChildren(preview, el('span', { textContent: 'เลื่อนให้เป็นภาพนี้' }));
    say('เลื่อนช่องให้เป็นภาพเหมือนตัวอย่างนะ');
    $('choices').replaceChildren();

    const grid = el('div', { className: 'slide' });
    const moves = el('div', { className: 'moves', textContent: 'เลื่อนแล้ว 0 ที' });
    let count = 0, done = false;
    const nodes = [];
    for (let id = 0; id < 8; id++) {
      const r = Math.floor(id / 3), c = id % 3;
      const t = el('button', { className: 'tile', ariaLabel: `ช่อง ${id + 1}` },
        [pictureSvg(pic, `${c * 100} ${r * 100} 100 100`)]);
      if (showNums) t.append(el('span', { className: 'n', textContent: id + 1 }));
      t.onclick = () => move(id);
      nodes[id] = t; grid.append(t);
    }
    const place = () => tiles.forEach((id, pos) => {
      if (id === 8) return;
      nodes[id].style.transform = `translate(${(pos % 3) * 100}%, ${Math.floor(pos / 3) * 100}%)`;
    });
    function move(id) {
      if (done) return;
      const pos = tiles.indexOf(id);
      if (!neighbors(pos).includes(blank)) { tone(180, 0.08, 0, 'square'); return; }
      [tiles[pos], tiles[blank]] = [tiles[blank], tiles[pos]];
      blank = pos; count++;
      moves.textContent = `เลื่อนแล้ว ${count} ที`;
      tone(440 + rand(200), 0.06); place();
      if (tiles.every((t, i) => t === i)) {
        done = true;
        // too many moves for this level counts as one mistake (affects level stars)
        if (count > Math.min(depth, 22) * 2 + 4) session.mistakes++;
        const last = el('button', { className: 'tile' }, [pictureSvg(pic, '200 200 100 100')]);
        last.style.transform = 'translate(200%, 200%)';
        later(() => { grid.append(last); grid.classList.add('solved'); }, 200);
        right(`เก่งมาก เลื่อน ${count} ที`);
      }
    }
    place();
    setBoard([grid, moves]);
  },
};

// ---------- jigsaw ----------
// Each cell is 100 units; tabs stick out up to 22 units, so a piece is drawn in a 150x150 box.
const JM = 25;
function jigsawEdge(ax, ay, bx, by, s) {
  if (!s) return `L${bx},${by}`;
  const dx = (bx - ax) / 100, dy = (by - ay) / 100;
  const nx = dy * s, ny = -dx * s; // outward normal (clockwise path)
  const P = (t, h) => `${(ax + dx * t * 100 + nx * h * 100).toFixed(1)},${(ay + dy * t * 100 + ny * h * 100).toFixed(1)}`;
  return `L${P(0.35, 0)} C${P(0.4, 0)} ${P(0.28, 0.22)} ${P(0.5, 0.22)} C${P(0.72, 0.22)} ${P(0.6, 0)} ${P(0.65, 0)} L${P(1, 0)}`;
}
function jigsawPath(r, c, rows, cols, hE, vE) {
  const x = c * 100, y = r * 100;
  return `M${x},${y} ` +
    jigsawEdge(x, y, x + 100, y, r === 0 ? 0 : -vE[r - 1][c]) + ' ' +
    jigsawEdge(x + 100, y, x + 100, y + 100, c === cols - 1 ? 0 : hE[r][c]) + ' ' +
    jigsawEdge(x + 100, y + 100, x, y + 100, r === rows - 1 ? 0 : vE[r][c]) + ' ' +
    jigsawEdge(x, y + 100, x, y, c === 0 ? 0 : -hE[r][c - 1]) + ' Z';
}
let jigsawUid = 0;

games.jigsaw = {
  title: 'ต่อจิ๊กซอว์', icon: '🧩',
  levels: {
    small: [
      { d: '4 ชิ้น มีภาพจาง', rc: [2, 2], ghost: true }, { d: '4 ชิ้น', rc: [2, 2] },
      { d: '6 ชิ้น มีภาพจาง', rc: [2, 3], ghost: true }, { d: '6 ชิ้น', rc: [2, 3] },
      { d: '9 ชิ้น มีภาพจาง', rc: [3, 3], ghost: true },
    ],
    big: [
      { d: '9 ชิ้น', rc: [3, 3] }, { d: '12 ชิ้น มีภาพจาง', rc: [3, 4], ghost: true }, { d: '12 ชิ้น', rc: [3, 4] },
      { d: '16 ชิ้น มีภาพจาง', rc: [4, 4], ghost: true }, { d: '16 ชิ้น', rc: [4, 4] },
    ],
  },
  round(lv) {
    const L = lvl(this, lv);
    const [rows, cols] = L.rc;
    const ghost = !!L.ghost;
    const W = cols * 100, H = rows * 100;
    const pic = fresh(() => pick(PICTURES));
    const uid = ++jigsawUid;
    const sign = () => (rand(2) ? 1 : -1);
    const hE = Array.from({ length: rows }, () => Array.from({ length: cols - 1 }, sign));
    const vE = Array.from({ length: rows - 1 }, () => Array.from({ length: cols }, sign));
    // artwork stretched (cropped, not distorted) to the board size
    const art = `<rect width="${W}" height="${H}" fill="${pic.bg}"/>` +
      `<svg width="${W}" height="${H}" viewBox="0 0 300 300" preserveAspectRatio="xMidYMid slice">${picInner(pic)}</svg>`;

    $('prompt').replaceChildren(el('span', { className: 'preview' }, pictureSvg(pic)), el('span', { textContent: 'ต่อภาพให้ครบ' }));
    say('ลากชิ้นส่วนไปวางให้ถูกที่นะ');
    $('choices').replaceChildren();

    const board = el('div', { className: 'jig-board' });
    board.style.aspectRatio = `${cols} / ${rows}`;
    if (rows === cols && rows >= 3) board.style.width = rows === 4 ? 'min(310px, 80vw)' : 'min(290px, 76vw)';
    const outlines = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) outlines.push(jigsawPath(r, c, rows, cols, hE, vE));
    board.append(svgNode(`<svg class="jig-bg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">` +
      (ghost ? `<g opacity=".28">${art}</g>` : '') +
      outlines.map((d) => `<path d="${d}" fill="none" stroke="#c9b79c" stroke-width="2" stroke-dasharray="6 5"/>`).join('') +
      `</svg>`));
    const tray = el('div', { className: 'jig-tray' });
    const status = el('div', { className: 'moves', textContent: `0/${rows * cols} ชิ้น` });

    let placed = 0, done = false, selected = null;
    const pieces = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const d = outlines[r * cols + c];
      const id = `jz${uid}-${r}-${c}`;
      const x0 = c * 100 - JM, y0 = r * 100 - JM;
      const node = svgNode(`<svg class="jig-piece" viewBox="${x0} ${y0} 150 150">` +
        `<defs><clipPath id="${id}"><path d="${d}"/></clipPath></defs>` +
        `<g clip-path="url(#${id})">${art}</g>` +
        `<path d="${d}" fill="none" stroke="#fff" stroke-width="2.5"/>` +
        `<path d="${d}" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="1"/></svg>`);
      const piece = { r, c, node, placed: false };
      node.dataset.slot = `${r}-${c}`;
      node.addEventListener('pointerdown', (e) => startDrag(e, piece));
      pieces.push(piece);
    }
    shuffle(pieces).forEach((p) => tray.append(p.node));

    const cellPx = () => board.clientWidth / cols;
    // smaller tray pieces when there are more of them, so board + tray fit one screen
    tray.dataset.scale = rows * cols <= 6 ? 0.72 : rows * cols <= 9 ? 0.56 : rows * cols <= 12 ? 0.5 : 0.44;
    tray.dataset.cols = cols;
    function sizeTray() {
      tray.style.setProperty('--pw', `${cellPx() * 1.5 * tray.dataset.scale}px`);
    }
    function placePiece(p) {
      p.placed = true; placed++;
      p.node.classList.remove('sel', 'dragging');
      p.node.removeAttribute('style');
      p.node.classList.add('placed');
      Object.assign(p.node.style, {
        left: `${((p.c * 100 - JM) / W) * 100}%`, top: `${((p.r * 100 - JM) / H) * 100}%`,
        width: `${(150 / W) * 100}%`, height: `${(150 / H) * 100}%`,
      });
      board.append(p.node);
      tone(700, 0.08); tone(900, 0.1, 0.06);
      status.textContent = `${placed}/${rows * cols} ชิ้น`;
      if (placed === rows * cols) {
        done = true;
        later(() => board.classList.add('solved'), 150);
        right('เก่งมาก ต่อภาพครบแล้ว');
      }
    }
    function backToTray(p, bad) {
      p.node.classList.remove('dragging');
      p.node.removeAttribute('style');
      tray.append(p.node);
      if (bad) { wrong(); p.node.classList.add('bad'); setTimeout(() => p.node.classList.remove('bad'), 450); }
    }
    // board cell under a screen point, or null
    function cellAt(x, y) {
      const b = board.getBoundingClientRect();
      if (x < b.left || x > b.right || y < b.top || y > b.bottom) return null;
      return { r: Math.floor(((y - b.top) / b.height) * rows), c: Math.floor(((x - b.left) / b.width) * cols) };
    }
    function startDrag(e, p) {
      if (done || p.placed) return;
      e.preventDefault();
      const rect = p.node.getBoundingClientRect();
      const sx = e.clientX, sy = e.clientY;
      let moved = false;
      const full = cellPx() * 1.5;
      const move = (ev) => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return;
        if (!moved) {
          moved = true;
          if (selected) { selected.node.classList.remove('sel'); selected = null; }
          p.node.classList.add('dragging');
          document.body.append(p.node);
        }
        // the piece's cell sits in the middle of its 150-unit box
        Object.assign(p.node.style, {
          width: `${full}px`, height: `${full}px`,
          left: `${ev.clientX - full / 2}px`, top: `${ev.clientY - full / 2}px`,
        });
      };
      const up = (ev) => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        if (!moved) { // tap: select this piece, then tap the board
          if (selected) selected.node.classList.remove('sel');
          selected = selected === p ? null : p;
          if (selected) { p.node.classList.add('sel'); tone(520, 0.06); }
          return;
        }
        const b = board.getBoundingClientRect(), cell = b.width / cols;
        const tx = b.left + (p.c + 0.5) * cell, ty = b.top + (p.r + 0.5) * cell;
        if (Math.hypot(ev.clientX - tx, ev.clientY - ty) < cell * 0.45) placePiece(p);
        else backToTray(p, !!cellAt(ev.clientX, ev.clientY));
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
      void rect;
    }
    board.addEventListener('pointerup', (e) => {
      if (!selected || done) return;
      const cell = cellAt(e.clientX, e.clientY);
      if (!cell) return;
      const p = selected; selected = null;
      p.node.classList.remove('sel');
      if (cell.r === p.r && cell.c === p.c) placePiece(p);
      else backToTray(p, true);
    });

    setBoard([board, status, tray]);
    sizeTray();
  },
};
window.addEventListener('resize', () => {
  const b = document.querySelector('.jig-board'), t = document.querySelector('.jig-tray');
  if (b && t) t.style.setProperty('--pw', `${(b.clientWidth / t.dataset.cols) * 1.5 * t.dataset.scale}px`);
});

// ---------- odd one out ----------
games.odd = {
  title: 'หาตัวที่ต่าง', icon: '🔍',
  levels: {
    small: [
      { d: '4 ช่อง ต่างกันชัด', size: 4, cols: 2, set: 0 }, { d: '6 ช่อง ต่างกันชัด', size: 6, cols: 3, set: 0 },
      { d: '9 ช่อง', size: 9, cols: 3, set: 1 }, { d: '9 ช่อง คล้ายกัน', size: 9, cols: 3, set: 2 },
      { d: '12 ช่อง คล้ายกัน', size: 12, cols: 4, set: 2 },
    ],
    big: [
      { d: '16 ช่อง คล้ายกัน', size: 16, cols: 4, set: 2 }, { d: '16 ช่อง คล้ายมาก', size: 16, cols: 4, set: 3 },
      { d: 'ตัวไหนหันคนละทาง', size: 16, cols: 4, set: 4 }, { d: '20 ช่อง คล้ายมาก', size: 20, cols: 5, set: 3 },
      { d: '25 ช่อง หันคนละทาง', size: 25, cols: 5, set: 4 },
    ],
  },
  sets: [
    [['🐶', '🍎'], ['🚗', '🌸'], ['⭐', '🐟'], ['🎈', '🐢'], ['🍌', '⚽'], ['🐱', '🚀'], ['🌞', '🍦']],
    [['🍎', '🍌'], ['🐶', '🐱'], ['🚗', '🚌'], ['🌸', '🌻'], ['🐟', '🐙'], ['🍓', '🍇'], ['⚽', '🏀']],
    [['🍎', '🍅'], ['🐶', '🐕'], ['🍊', '🍑'], ['🐤', '🐥'], ['🌸', '🌺'], ['🚗', '🚙'], ['🐻', '🧸'], ['⚽', '🏐']],
    [['😀', '😃'], ['🙂', '😊'], ['🐱', '😺'], ['🌑', '🌚'], ['🧡', '💛'], ['🔵', '🫐'], ['🐵', '🙈'], ['🍏', '🍐']],
    [['🐟'], ['🐌'], ['🚗'], ['🐢'], ['🦆'], ['🐘'], ['🐕'], ['🐊'], ['🦒'], ['🚂'], ['🐓'], ['🚜']],
  ],
  round(lv) {
    const L = lvl(this, lv);
    const { size, cols } = L;
    const flip = L.set === 4;
    const set = fresh(() => pick(this.sets[L.set]));
    // randomly swap which emoji is the "many" and which is the odd one
    const [same, diff] = flip ? [set[0], set[0]] : rand(2) ? set : [set[1], set[0]];
    const oddPos = rand(size);
    if (flip) setPrompt('ตัวไหนหันคนละทาง?', 'หาตัวที่หันไปคนละทางนะ');
    else setPrompt('ตัวไหนไม่เหมือนเพื่อน?', 'หาตัวที่ไม่เหมือนเพื่อนนะ');
    $('choices').replaceChildren();
    const grid = el('div', { className: 'odd-grid' });
    grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    grid.style.setProperty('--odd-size', { 4: '3.6rem', 6: '3.2rem', 9: '3rem', 12: '2.4rem', 16: '2.2rem', 20: '1.9rem', 25: '1.7rem' }[size]);
    let done = false;
    for (let i = 0; i < size; i++) {
      const isOdd = i === oddPos;
      const face = el('span', { textContent: isOdd ? diff : same });
      if (flip && isOdd) face.className = 'flip';
      const b = el('button', { className: 'odd-item', ariaLabel: isOdd ? 'ตัวที่ต่าง' : 'ตัวเหมือน' }, [face]);
      b.onclick = () => {
        if (done) return;
        if (isOdd) { done = true; b.classList.add('good'); right(); }
        else { wrong(); b.classList.add('bad'); setTimeout(() => b.classList.remove('bad'), 450); }
      };
      grid.append(b);
    }
    setBoard(grid);
  },
};

// ---------- simon (repeat the sequence) ----------
const PADS = [
  { color: '#ff4d4d', icon: '🐶', freq: 262 },
  { color: '#2ecc40', icon: '🐸', freq: 330 },
  { color: '#1e88ff', icon: '🐳', freq: 392 },
  { color: '#ffd400', icon: '🐥', freq: 523 },
  { color: '#b05cff', icon: '🦄', freq: 587 },
  { color: '#ff8c1a', icon: '🦊', freq: 659 },
];
games.simon = {
  title: 'จำลำดับ', icon: '🎵',
  levels: {
    small: [
      { d: '3 ปุ่ม จำ 2 ตัว', pads: 3, len: 2, speed: 800 }, { d: '3 ปุ่ม จำ 3 ตัว', pads: 3, len: 3, speed: 750 },
      { d: '4 ปุ่ม จำ 3 ตัว', pads: 4, len: 3, speed: 700 }, { d: '4 ปุ่ม จำ 4 ตัว', pads: 4, len: 4, speed: 650 },
      { d: '6 ปุ่ม จำ 4 ตัว', pads: 6, len: 4, speed: 650 },
    ],
    big: [
      { d: '4 ปุ่ม จำ 4 ตัว', pads: 4, len: 4, speed: 600 }, { d: '4 ปุ่ม จำ 5 ตัว', pads: 4, len: 5, speed: 550 },
      { d: '6 ปุ่ม จำ 5 ตัว', pads: 6, len: 5, speed: 500 }, { d: '6 ปุ่ม จำ 6 ตัว', pads: 6, len: 6, speed: 450 },
      { d: '6 ปุ่ม จำ 7 ตัว เร็วมาก', pads: 6, len: 7, speed: 400 },
    ],
  },
  round(lv) {
    const L = lvl(this, lv);
    const nPads = L.pads, len = L.len, speed = L.speed;
    const pads = PADS.slice(0, nPads);
    const seq = fresh(() => Array.from({ length: len }, () => rand(nPads)));
    let input = 0, playing = true, done = false;

    $('prompt').replaceChildren(el('span', { textContent: 'ดูแล้วกดตามนะ' }),
      el('button', { className: 'speak', textContent: '🔁', ariaLabel: 'ดูอีกครั้ง', onclick: () => { if (!playing && !done) { wrongReplay(false); } } }));
    $('choices').replaceChildren();
    const grid = el('div', { className: 'simon wait' });
    grid.style.gridTemplateColumns = `repeat(${nPads === 4 ? 2 : 3}, 1fr)`;
    const status = el('div', { className: 'simon-status' });
    const dots = el('div', { className: 'simon-seq' }, seq.map(() => el('span')));
    const btns = pads.map((p, i) => {
      const b = el('button', { className: 'pad', textContent: p.icon, ariaLabel: `ปุ่ม ${i + 1}` });
      b.style.background = p.color;
      b.onclick = () => press(i);
      return b;
    });
    grid.append(...btns);

    const flash = (i, ms) => {
      btns[i].classList.add('lit'); tone(pads[i].freq, ms / 1000 * 0.8, 0, 'triangle');
      later(() => btns[i].classList.remove('lit'), ms * 0.7);
    };
    function playSeq(delay = 900) {
      playing = true; input = 0;
      grid.classList.add('wait');
      [...dots.children].forEach((d) => d.classList.remove('ok'));
      status.textContent = '👀 ดูให้ดีนะ...';
      seq.forEach((i, k) => later(() => flash(i, speed), delay + k * speed));
      later(() => {
        playing = false; grid.classList.remove('wait');
        status.textContent = '👆 ถึงตาหนูแล้ว!';
      }, delay + seq.length * speed);
    }
    function wrongReplay(isMistake) {
      if (isMistake) { wrong(); status.textContent = '❌ ไม่ใช่นะ ดูใหม่อีกครั้ง'; }
      playSeq(isMistake ? 1100 : 300);
    }
    function press(i) {
      if (playing || done) return;
      flash(i, 350);
      if (i !== seq[input]) { playing = true; wrongReplay(true); return; }
      dots.children[input].classList.add('ok');
      input++;
      if (input === seq.length) { done = true; status.textContent = '🎉 ถูกต้อง!'; right(); }
    }

    setBoard([grid, dots, status]);
    say('ดูแล้วกดตามนะ');
    playSeq(1200);
  },
};

// ---------- pattern (what comes next?) ----------
const PATTERN_SETS = [
  ['🍎', '🍌', '🍇', '🍊'], ['🐶', '🐱', '🐰', '🐸'], ['🔴', '🟡', '🔵', '🟢'],
  ['⭐', '🌙', '☀️', '☁️'], ['🚗', '🚌', '🚲', '✈️'], ['🌸', '🍀', '🍄', '🌻'],
];
const ARROWS = ['⬆️', '↗️', '➡️', '↘️', '⬇️', '↙️', '⬅️', '↖️'];
const PAT_SHAPES = ['วงกลม', 'สามเหลี่ยม', 'สี่เหลี่ยมจัตุรัส', 'ดาว', 'หัวใจ'];
const PAT_COLORS = ['#ff5a5a', '#1e88ff', '#2ecc40', '#ffb300', '#9b4dff'];
const patCell = (content, miss) => el('span', { className: 'pat' + (miss ? ' miss' : '') }, [miss ? '?' : content]);

games.pattern = {
  title: 'ต่อแบบรูป', icon: '🔁',
  levels: {
    small: [
      { d: 'แบบ AB', units: [[0, 1]], o: 2 },
      { d: 'แบบ AAB / ABB', units: [[0, 0, 1], [0, 1, 1]], o: 2 },
      { d: 'แบบ ABC', units: [[0, 1, 2]], o: 3 },
      { d: 'แบบ AABB / ABAC', units: [[0, 0, 1, 1], [0, 1, 0, 2], [0, 1, 2, 1]], o: 3 },
      { d: 'หาช่องที่หายไป', units: [[0, 1], [0, 1, 2], [0, 0, 1]], o: 3, mid: true },
    ],
    big: [
      { d: 'แบบยาว หาช่องที่หายไป', units: [[0, 1, 2, 3], [0, 0, 1, 2], [0, 1, 1, 2, 2], [0, 1, 2, 1]], o: 4, mid: true },
      { d: 'ลูกศรหมุน', kind: 'arrow' },
      { d: 'รูปทรงและสีเปลี่ยนคนละจังหวะ', kind: 'shapeColor' },
      { d: 'ลำดับตัวเลข', kind: 'num' },
      { d: 'ลำดับตัวเลขขั้นสูง', kind: 'num2' },
    ],
  },
  round(lv) {
    const L = lvl(this, lv);
    if (L.kind) return this[L.kind]();
    const { unit, sym, total, miss } = fresh(() => {
      const unit = pick(L.units), u = unit.length;
      const total = L.mid ? Math.min(3 * u, 10) : Math.min(2 * u + 1 + rand(u), 10);
      return { unit, sym: shuffle(pick(PATTERN_SETS)), total, miss: L.mid ? rand(total) : total - 1 };
    });
    const seq = Array.from({ length: total }, (_, i) => sym[unit[i % unit.length]]);
    const ans = seq[miss];
    const used = [...new Set(unit)].map((k) => sym[k]);
    const opts = shuffle([...used, ...sym.filter((s) => !used.includes(s))].slice(0, Math.max(L.o, used.length)));
    if (L.mid) setPrompt('ช่องที่หายไปคืออะไร?', 'ดูแบบรูป แล้วหาช่องที่หายไปนะ');
    else setPrompt('ต่อไปคืออะไร?', 'ดูแบบรูป แล้วเลือกตัวต่อไปนะ');
    const cells = seq.map((s, i) => patCell(s, i === miss));
    setBoard(cells, 'pattern-board');
    choices(opts.map((s) => ({ label: s, value: s })), ans, null, () => this.reveal(cells[miss], ans));
  },
  reveal(cell, content) {
    cell.classList.remove('miss'); cell.classList.add('found');
    cell.replaceChildren(content);
  },
  arrow() {
    const { start, step } = fresh(() => ({ start: rand(8), step: pick([2, -2, 1, -1]) }));
    const at = (k) => ARROWS[(((start + step * k) % 8) + 8) % 8];
    const seq = Array.from({ length: 5 }, (_, k) => at(k));
    const ans = at(5);
    const set = new Set([ans, at(4), at(6), ARROWS[(ARROWS.indexOf(ans) + 4) % 8]]);
    for (const a of shuffle(ARROWS)) { if (set.size >= 4) break; set.add(a); }
    setPrompt('ลูกศรหมุนไป ต่อไปชี้ทางไหน?', 'ลูกศรหมุนไปเรื่อยๆ ต่อไปจะชี้ทางไหน');
    const cells = [...seq.map((a) => patCell(a)), patCell('', true)];
    setBoard(cells, 'pattern-board');
    choices(shuffle([...set]).slice(0, 4).map((a) => ({ label: a, value: a })), ans, null, () => this.reveal(cells[5], ans));
  },
  shapeColor() {
    const { shapes, colors, sp } = fresh(() => ({ shapes: sample(PAT_SHAPES, 3), colors: sample(PAT_COLORS, 3), sp: pick([2, 3]) }));
    const cp = 5 - sp; // shape and colour repeat on different beats (2 and 3)
    const item = (k) => [shapes[k % sp], colors[k % cp]];
    const node = ([s, c]) => shapeSvg(s, c, 0, 'pat-shape');
    const [as, ac] = item(6);
    const otherShape = shapes.find((s, i) => i < sp && s !== as) || shapes.find((s) => s !== as);
    const otherColor = colors.find((c, i) => i < cp && c !== ac) || colors.find((c) => c !== ac);
    const opts = [[as, ac], [otherShape, ac], [as, otherColor], [otherShape, otherColor]];
    setPrompt('ต่อไปคือรูปไหน?', 'ดูทั้งรูปทรงและสีนะ ต่อไปคือรูปไหน');
    const cells = [...Array.from({ length: 6 }, (_, k) => patCell(node(item(k)))), patCell('', true)];
    setBoard(cells, 'pattern-board');
    choices(shuffle(opts).map((o) => ({ value: o.join('|'), node: node(o) })), `${as}|${ac}`, null,
      () => this.reveal(cells[6], node([as, ac])));
  },
  num() {
    const { start, step, miss } = fresh(() => {
      const step = pick([2, 3, 4, 5, 10, -2, -3, -5]);
      const start = step > 0 ? randInt(0, 20) : randInt(-step * 5, 40);
      return { start, step, miss: pick([2, 3, 5, 5]) };
    });
    const seq = Array.from({ length: 6 }, (_, k) => start + step * k);
    this.numBoard(seq, miss, [step, -step, 1, -1, 2 * step], step > 0 ? `เพิ่มทีละ ${step}` : `ลดทีละ ${-step}`);
  },
  num2() {
    const seq = fresh(() => {
      const kind = pick(['double', 'grow', 'alt', 'square']);
      if (kind === 'double') { const a = randInt(1, 3); return Array.from({ length: 6 }, (_, k) => a * 2 ** k); }
      if (kind === 'grow') { let v = randInt(1, 5); return Array.from({ length: 6 }, (_, k) => (v += k)); }
      if (kind === 'square') return Array.from({ length: 6 }, (_, k) => (k + 1) ** 2);
      const up = randInt(3, 5), down = randInt(1, up - 1); let v = randInt(1, 10);
      return Array.from({ length: 6 }, (_, k) => (k === 0 ? v : (v += k % 2 ? up : -down)));
    });
    const d = seq[5] - seq[4];
    this.numBoard(seq, 5, [1, -1, 2, -2, d, -d, seq[4] - seq[3]], '');
  },
  numBoard(seq, miss, deltas, rule) {
    const ans = seq[miss];
    setPrompt('เลขที่หายไปคือ?', 'ดูว่าเลขเปลี่ยนไปทีละเท่าไร แล้วหาเลขที่หายไปนะ');
    const cells = seq.map((v, i) => el('span', { className: 'seqnum' + (i === miss ? ' miss' : ''), textContent: i === miss ? '?' : v }));
    setBoard(cells);
    choices(offsetOptions(ans, deltas, 4, 0), ans, rule || null, () => { cells[miss].textContent = ans; cells[miss].classList.remove('miss'); });
  },
};

// ---------- robot path (plan the moves) ----------
const DIRS = { u: [-1, 0, '⬆️', 'ขึ้น'], d: [1, 0, '⬇️', 'ลง'], l: [0, -1, '⬅️', 'ซ้าย'], r: [0, 1, '➡️', 'ขวา'] };
// fewest commands from a to b on an n×n grid, where one command moves 1..maxRun cells straight
function robotMoves(n, blocked, a, b, maxRun) {
  const dist = new Map([[a, 0]]), q = [a];
  for (let h = 0; h < q.length; h++) {
    const p = q[h];
    if (p === b) return dist.get(p);
    for (const [dr, dc] of Object.values(DIRS)) {
      let r = Math.floor(p / n), c = p % n;
      for (let k = 1; k <= maxRun; k++) {
        r += dr; c += dc;
        if (r < 0 || c < 0 || r >= n || c >= n || blocked.has(r * n + c)) break;
        const np = r * n + c;
        if (!dist.has(np)) { dist.set(np, dist.get(p) + 1); q.push(np); }
      }
    }
  }
  return -1;
}

games.robot = {
  title: 'พาน้องกลับบ้าน', icon: '🤖',
  levels: {
    small: [
      { d: 'กดทีละก้าว', n: 3, rocks: 1, direct: true, min: 2 },
      { d: 'กดทีละก้าว มีต้นไม้ขวาง', n: 4, rocks: 3, direct: true, min: 3 },
      { d: 'วางลูกศรก่อน แล้วกดเดิน', n: 3, rocks: 1, min: 2 },
      { d: 'วางลูกศร มีต้นไม้ขวาง', n: 4, rocks: 3, min: 3 },
      { d: 'ทางไกลขึ้น', n: 4, rocks: 4, min: 4 },
    ],
    big: [
      { d: '5×5 มีสิ่งกีดขวาง', n: 5, rocks: 6, min: 5 },
      { d: 'เก็บดาวก่อนกลับบ้าน', n: 5, rocks: 5, star: true, min: 5 },
      { d: 'ทางคดเคี้ยว + เก็บดาว', n: 5, rocks: 8, star: true, min: 6 },
      { d: 'คำสั่งซ้ำ ×2 ×3 (จำกัดคำสั่ง)', n: 6, rocks: 7, rep: true, min: 6 },
      { d: 'คำสั่งซ้ำ + เก็บดาว', n: 6, rocks: 8, rep: true, star: true, min: 7 },
    ],
  },
  makeMap(L) {
    const { n } = L;
    for (let tries = 0; tries < 500; tries++) {
      const cells = shuffle(Array.from({ length: n * n }, (_, i) => i));
      const start = cells[0], home = cells[1], star = L.star ? cells[2] : -1;
      const rocks = new Set(cells.slice(L.star ? 3 : 2, (L.star ? 3 : 2) + L.rocks));
      const steps = L.star ? robotMoves(n, rocks, start, star, 1) + robotMoves(n, rocks, star, home, 1) : robotMoves(n, rocks, start, home, 1);
      if (L.star && (robotMoves(n, rocks, start, star, 1) < 2 || robotMoves(n, rocks, star, home, 1) < 2)) continue;
      if (steps < L.min || steps > L.min + 4) continue;
      let limit = 0;
      if (L.rep) {
        const cmds = L.star ? robotMoves(n, rocks, start, star, 3) + robotMoves(n, rocks, star, home, 3) : robotMoves(n, rocks, start, home, 3);
        if (steps - cmds < 2) continue; // repeats must actually help
        limit = cmds + 1;
      }
      return { start, home, star, rocks: [...rocks], limit, steps };
    }
    return null;
  },
  round(lv) {
    const L = lvl(this, lv);
    const { n } = L;
    const map = fresh(() => this.makeMap(L));
    const rocks = new Set(map.rocks);
    const hero = (me() && me().avatar) || '🐰';
    const maxCmds = map.limit || 14;
    let pos = map.start, got = false, busy = false, done = false;
    const program = [];

    if (L.direct) setPrompt(`พา ${hero} กลับบ้าน 🏠`, 'กดลูกศร พาน้องกลับบ้านนะ');
    else if (L.star) setPrompt('เก็บ ⭐ แล้วกลับ 🏠', 'วางลูกศรให้ไปเก็บดาวก่อน แล้วกลับบ้าน จากนั้นกดปุ่มเดินนะ');
    else setPrompt('วางลูกศร แล้วกด ▶️', 'วางลูกศรให้ครบก่อน แล้วกดปุ่มเดินนะ');
    $('choices').replaceChildren();

    const grid = el('div', { className: 'robot-grid' });
    grid.style.setProperty('--n', n);
    grid.dataset.n = n;
    const cellNodes = [];
    for (let i = 0; i < n * n; i++) {
      const kind = rocks.has(i) ? 'rock' : i === map.home ? 'home' : i === map.star ? 'star' : '';
      const c = el('div', { className: 'rcell ' + kind, textContent: { rock: pick(['🌳', '🪨', '🌵']), home: '🏠', star: '⭐' }[kind] || '' });
      c.dataset.kind = kind || 'empty';
      if (i === map.start) c.dataset.start = '1';
      cellNodes.push(c); grid.append(c);
    }
    const heroNode = el('div', { className: 'hero', textContent: hero });
    grid.append(heroNode);
    const place = () => { heroNode.style.transform = `translate(${(pos % n) * 100}%, ${Math.floor(pos / n) * 100}%)`; };
    const status = el('div', { className: 'moves' });
    const prog = el('div', { className: 'prog' });

    function renderProg(active = -1) {
      prog.replaceChildren(...program.map((t, i) => {
        const b = el('button', { className: 'tok' + (i === active ? ' now' : ''), textContent: DIRS[t.dir][2] + (t.n > 1 ? `×${t.n}` : ''), ariaLabel: 'ลบคำสั่งนี้' });
        b.onclick = () => { if (busy || done) return; program.splice(i, 1); tone(300, 0.06); renderProg(); };
        return b;
      }));
      if (!program.length) prog.append(el('span', { className: 'hint', textContent: 'แตะลูกศรด้านล่างเพื่อวางคำสั่ง' }));
      status.textContent = map.limit ? `คำสั่ง ${program.length}/${map.limit}` : '';
    }
    function bump() {
      heroNode.classList.remove('bump'); void heroNode.offsetWidth; heroNode.classList.add('bump');
      tone(160, 0.12, 0, 'square');
    }
    function arrive() {
      if (pos === map.star && !got) {
        got = true; cellNodes[map.star].classList.add('got'); tone(880, 0.1); tone(1180, 0.12, 0.08);
      }
      if (pos === map.home && (map.star < 0 || got)) {
        done = true; heroNode.classList.add('home');
        right('เก่งมาก ถึงบ้านแล้ว');
        return true;
      }
      return false;
    }
    // one step; returns false if blocked
    function step(dir) {
      const [dr, dc] = DIRS[dir];
      const r = Math.floor(pos / n) + dr, c = (pos % n) + dc;
      if (r < 0 || c < 0 || r >= n || c >= n || rocks.has(r * n + c)) { bump(); return false; }
      pos = r * n + c; place(); tone(500 + rand(120), 0.05);
      return true;
    }
    function resetHero() {
      pos = map.start; got = false; place();
      if (map.star >= 0) cellNodes[map.star].classList.remove('got');
    }
    function fail(msg) {
      wrong(); status.textContent = '❌ ' + msg;
      later(() => { resetHero(); busy = false; renderProg(); }, 1000);
    }
    function run() {
      if (busy || done) return;
      if (!program.length) { say('วางลูกศรก่อนนะ'); return; }
      busy = true; resetHero();
      const steps = program.flatMap((t, i) => Array(t.n).fill([t.dir, i]));
      let k = 0;
      const tick = () => {
        if (k >= steps.length) { fail(map.star >= 0 && !got ? 'ยังไม่ได้เก็บดาว ลองแก้คำสั่งนะ' : 'ยังไม่ถึงบ้าน ลองแก้คำสั่งนะ'); return; }
        const [dir, ti] = steps[k++];
        renderProg(ti);
        if (!step(dir)) { fail('ชนแล้ว! ลองแก้คำสั่งนะ'); return; }
        if (arrive()) { renderProg(); return; }
        later(tick, 430);
      };
      later(tick, 250);
    }
    function press(dir) {
      if (busy || done) return;
      if (L.direct) { if (step(dir)) arrive(); return; }
      if (program.length >= maxCmds) {
        bump(); say(map.limit ? `ใช้ได้ไม่เกิน ${map.limit} คำสั่ง ลองใช้ปุ่มซ้ำนะ` : 'คำสั่งเต็มแล้ว');
        return;
      }
      program.push({ dir, n: 1 }); tone(620, 0.05); renderProg();
    }
    function repeat(times) {
      if (busy || done || !program.length) return;
      const last = program[program.length - 1];
      last.n = last.n === times ? 1 : times; tone(760, 0.06); renderProg();
    }

    const pad = el('div', { className: 'robot-pad' + (L.direct ? ' direct' : '') });
    for (const d of ['u', 'l', 'r', 'd']) {
      const b = el('button', { className: 'rbtn ' + d, textContent: DIRS[d][2], ariaLabel: DIRS[d][3] });
      b.dataset.dir = d;
      b.onclick = () => press(d);
      pad.append(b);
    }
    const parts = [grid];
    if (L.direct) {
      parts.push(pad);
    } else {
      const tools = el('div', { className: 'robot-tools' });
      if (L.rep) for (const t of [2, 3]) tools.append(el('button', { className: 'rtool rep', textContent: `×${t}`, ariaLabel: `ซ้ำ ${t} ครั้ง`, onclick: () => repeat(t) }));
      tools.append(
        el('button', { className: 'rtool', textContent: '⌫', ariaLabel: 'ลบ', onclick: () => { if (!busy && !done && program.pop()) { tone(300, 0.06); renderProg(); } } }),
        el('button', { className: 'rtool run', textContent: '▶️ เดิน', ariaLabel: 'เดิน', onclick: run }),
      );
      if (map.limit) parts.push(status);
      parts.push(prog, el('div', { className: 'robot-ctrl' }, [pad, tools]));
      renderProg();
    }
    place();
    setBoard(parts, 'robot-board');
  },
};

// ---------- picture sudoku ----------
const SUDOKU_SETS = {
  3: [['🐶', '🐱', '🐰'], ['🍎', '🍌', '🍇'], ['🔴', '🟡', '🔵']],
  4: [['🍎', '🍌', '🍇', '🍊'], ['🐶', '🐱', '🐰', '🐸'], ['🚗', '🚌', '🚲', '✈️']],
  6: [['🍎', '🍌', '🍇', '🍊', '🍉', '🥝'], ['🐶', '🐱', '🐰', '🐸', '🐼', '🦁'], ['1', '2', '3', '4', '5', '6']],
};
const boxOf = (n) => (n === 4 ? [2, 2] : n === 6 ? [2, 3] : [1, n]); // [rows, cols] per box
function sudokuSolve(g, n, limit = 2) {
  const [br, bc] = boxOf(n);
  const ok = (i, v) => {
    const r = Math.floor(i / n), c = i % n, r0 = r - (r % br), c0 = c - (c % bc);
    for (let k = 0; k < n; k++) {
      if (g[r * n + k] === v || g[k * n + c] === v) return false;
      if (g[(r0 + Math.floor(k / bc)) * n + c0 + (k % bc)] === v) return false;
    }
    return true;
  };
  let count = 0;
  (function go() {
    const i = g.indexOf(-1);
    if (i < 0) { count++; return; }
    for (let v = 0; v < n && count < limit; v++) if (ok(i, v)) { g[i] = v; go(); g[i] = -1; }
  })();
  return count;
}
function makeSudoku(n, holes) {
  const [br, bc] = boxOf(n);
  const band = (size, groups) => shuffle([...Array(groups).keys()]).flatMap((b) => shuffle([...Array(size).keys()]).map((k) => b * size + k));
  const rows = band(br, n / br), cols = band(bc, n / bc), perm = shuffle([...Array(n).keys()]);
  const sol = [];
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    const R = rows[r], C = cols[c];
    sol.push(perm[(bc * (R % br) + Math.floor(R / br) + C) % n]);
  }
  for (let tries = 0; tries < 30; tries++) {
    const g = [...sol];
    let removed = 0;
    for (const i of shuffle([...Array(n * n).keys()])) {
      if (removed >= holes) break;
      const v = g[i]; g[i] = -1;
      if (sudokuSolve([...g], n) === 1) removed++; else g[i] = v;
    }
    if (removed >= holes) return { sol, grid: g };
  }
  return makeSudoku(n, holes);
}

games.sudoku = {
  title: 'ซูโดกุภาพ', icon: '🧠',
  levels: {
    small: [
      { d: '3×3 เติม 2 ช่อง', n: 3, holes: 2 }, { d: '3×3 เติม 3 ช่อง', n: 3, holes: 3 },
      { d: '3×3 เติม 4 ช่อง', n: 3, holes: 4 }, { d: '4×4 เติม 4 ช่อง', n: 4, holes: 4 },
      { d: '4×4 เติม 6 ช่อง', n: 4, holes: 6 },
    ],
    big: [
      { d: '4×4 เติม 6 ช่อง', n: 4, holes: 6 }, { d: '4×4 เติม 8 ช่อง', n: 4, holes: 8 },
      { d: '4×4 เติม 10 ช่อง', n: 4, holes: 10 }, { d: '6×6 เติม 8 ช่อง', n: 6, holes: 8 },
      { d: '6×6 เติม 12 ช่อง', n: 6, holes: 12 },
    ],
  },
  round(lv) {
    const L = lvl(this, lv);
    const { n } = L;
    const [br, bc] = boxOf(n);
    const { sol, grid: g } = fresh(() => makeSudoku(n, L.holes));
    const syms = pick(SUDOKU_SETS[n]);
    if (n === 3) setPrompt('ไม่ซ้ำ แถว · แนวตั้ง', 'เติมภาพให้ครบ แต่ละแถวและแต่ละแนวตั้ง ต้องมีภาพไม่ซ้ำกันนะ');
    else setPrompt('ไม่ซ้ำ แถว · แนวตั้ง · กรอบ', 'เติมภาพให้ครบ ห้ามซ้ำในแถว แนวตั้ง และในกรอบเดียวกันนะ');
    $('choices').replaceChildren();

    const board = el('div', { className: 'sudoku' });
    board.style.setProperty('--n', n);
    let selected = -1, left = L.holes;
    const cells = g.map((v, i) => {
      const r = Math.floor(i / n), c = i % n;
      const cell = el('button', { className: 'scell' + (v < 0 ? ' empty' : ' given'), textContent: v < 0 ? '' : syms[v], ariaLabel: v < 0 ? 'ช่องว่าง' : syms[v] });
      if (n > 3 && c > 0 && c % bc === 0) cell.classList.add('bl');
      if (n > 3 && r > 0 && r % br === 0) cell.classList.add('bt');
      cell.onclick = () => { if (g[i] < 0) { select(i); tone(560, 0.05); } };
      board.append(cell);
      return cell;
    });
    function select(i) {
      selected = i;
      const r = Math.floor(i / n), c = i % n;
      cells.forEach((cell, j) => {
        const rj = Math.floor(j / n), cj = j % n;
        const sameBox = n > 3 && Math.floor(rj / br) === Math.floor(r / br) && Math.floor(cj / bc) === Math.floor(c / bc);
        cell.classList.toggle('sel', j === i);
        cell.classList.toggle('hl', j !== i && (rj === r || cj === c || sameBox));
      });
    }
    const nextEmpty = (from) => {
      for (let k = 1; k <= n * n; k++) { const j = (from + k) % (n * n); if (g[j] < 0) return j; }
      return -1;
    };
    const palette = el('div', { className: 'palette' });
    palette.style.setProperty('--n', n);
    syms.forEach((s, v) => {
      const b = el('button', { className: 'pal', textContent: s, ariaLabel: s });
      b.onclick = () => {
        if (selected < 0 || g[selected] >= 0) return;
        const cell = cells[selected];
        if (sol[selected] === v) {
          g[selected] = v; left--;
          cell.textContent = s; cell.classList.remove('empty'); cell.classList.add('filled');
          tone(700, 0.08); tone(900, 0.1, 0.06);
          if (left === 0) {
            cells.forEach((x) => x.classList.remove('sel', 'hl'));
            board.classList.add('solved');
            right('เก่งมาก ไม่ซ้ำกันเลย');
          } else select(nextEmpty(selected));
        } else {
          wrong();
          cell.classList.remove('bad'); void cell.offsetWidth; cell.classList.add('bad');
          b.classList.add('bad'); setTimeout(() => b.classList.remove('bad'), 450);
        }
      };
      palette.append(b);
    });
    select(nextEmpty(n * n - 1));
    setBoard([board, palette], 'sudoku-board');
  },
};

// ---------- progress ----------
// progress key per age group: 3-6 uses the plain game name (older saves stay valid), 7-10 adds "@big"
const progressKey = (name, a = age()) => (a === 'big' ? `${name}@big` : name);
function gp(name) { return (me().progress[progressKey(name)] ||= { unlocked: 1, best: {} }); }
function saveProgress() { savePlayers(); }
function statsOf(p, a = p.age || 'small') {
  let passed = 0, trophies = 0;
  for (const [key, g] of Object.entries(p.progress)) {
    if (key.endsWith('@big') !== (a === 'big')) continue;
    for (const s of Object.values(g.best)) { passed++; trophies += s; }
  }
  return { passed, trophies };
}

// ---------- players & leaderboard ----------
let chosenAvatar = AVATARS[0];
let chosenAge = 'small';
function renderAgePick() {
  $('agePick').replaceChildren(...Object.entries(AGES).map(([key, a]) => {
    const b = el('button', { className: 'age-opt' + (key === chosenAge ? ' sel' : '') },
      [el('span', { className: 'ai', textContent: a.icon }), el('span', { textContent: a.label })]);
    b.onclick = () => { chosenAge = key; say(`เด็ก ${a.say}`); renderAgePick(); };
    return b;
  }));
}

function showPlayers() {
  stopAll();
  show('players', 'ผู้เล่น & คะแนน');
  $('homeBtn').classList.toggle('hidden', !me());
  const ranked = [...players].sort((a, b) => b.score - a.score || statsOf(b).trophies - statsOf(a).trophies);
  $('rankList').replaceChildren(...ranked.map((p, i) => {
    const { passed, trophies } = statsOf(p);
    const total = Object.keys(games).length * LEVELS;
    const del = el('button', { className: 'del', textContent: '🗑️', ariaLabel: `ลบ ${p.name}` });
    del.onclick = (e) => {
      e.stopPropagation();
      if (!confirm(`ลบผู้เล่น "${p.name}" และคะแนนทั้งหมด?`)) return;
      players = players.filter((x) => x.id !== p.id);
      if (currentId === p.id) currentId = players[0]?.id ?? null;
      updateStars(); showPlayers();
    };
    const name = el('div', { className: 'name', textContent: p.name });
    if (p.id === currentId) name.append(el('span', { className: 'badge', textContent: 'กำลังเล่น' }));
    const row = el('li', { className: 'rank-row' + (p.id === currentId ? ' me' : '') }, [
      el('span', { className: 'rank', textContent: ['🥇', '🥈', '🥉'][i] || i + 1 }),
      el('span', { className: 'av', textContent: p.avatar }),
      el('div', { className: 'info' }, [name, el('div', { className: 'sub', textContent: `${AGES[p.age || 'small'].icon} ${AGES[p.age || 'small'].label} · ผ่าน ${passed}/${total} · 🏅 ${trophies}` })]),
      el('span', { className: 'score', textContent: `⭐ ${p.score}` }),
      del,
    ]);
    row.onclick = () => selectPlayer(p.id);
    return row;
  }));
  $('newPlayerTitle').textContent = players.length ? 'เพิ่มผู้เล่นใหม่' : 'สวัสดี! หนูชื่ออะไร?';
  $('rankTitle').classList.toggle('hidden', !players.length);
  chosenAvatar = AVATARS.find((a) => !players.some((p) => p.avatar === a)) || AVATARS[0];
  renderAgePick();
  $('avatarPick').replaceChildren(...AVATARS.map((a) => {
    const b = el('button', { textContent: a, className: a === chosenAvatar ? 'sel' : '', ariaLabel: a });
    b.onclick = () => { chosenAvatar = a; tone(600, 0.08); showAvatarSel(); };
    return b;
  }));
  if (!players.length) say('สวัสดีจ้า หนูชื่ออะไร');
}
function showAvatarSel() {
  [...$('avatarPick').children].forEach((b) => b.classList.toggle('sel', b.textContent === chosenAvatar));
}

function selectPlayer(id) {
  currentId = id; updateStars();
  say(`สวัสดี ${me().name}`);
  showMenu();
}

function addPlayer() {
  const input = $('nameInput');
  const name = input.value.trim().replace(/\s+/g, ' ');
  if (!name) {
    input.classList.add('bad'); sfxBad(); say('พิมพ์ชื่อก่อนนะ');
    setTimeout(() => input.classList.remove('bad'), 450);
    input.focus();
    return;
  }
  const existing = players.find((p) => p.name === name);
  if (existing) { input.value = ''; selectPlayer(existing.id); return; }
  const p = { id: Date.now().toString(36) + rand(1000), name, avatar: chosenAvatar, age: chosenAge, score: 0, progress: {} };
  // carry over scores saved before player profiles existed
  if (!players.length) {
    p.score = store.get('stars', 0);
    p.progress = store.get('progress', {});
    try { localStorage.removeItem('stars'); localStorage.removeItem('progress'); } catch {}
  }
  players.push(p);
  input.value = '';
  selectPlayer(p.id);
}
function starsFor(mistakes) { return mistakes === 0 ? 3 : mistakes <= 2 ? 2 : 1; }

// ---------- screens ----------
let currentGame = null;
function show(screen, title) {
  for (const s of ['menu', 'levels', 'game', 'result', 'players', 'settings']) $(s).classList.toggle('hidden', s !== screen);
  $('homeBtn').classList.toggle('hidden', screen === 'menu');
  $('title').textContent = title || 'เกมหนูน้อย';
  window.scrollTo(0, 0);
}

function stopAll() {
  clearTimers();
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}

function greeting() {
  const p = me();
  const hour = new Date().getHours();
  const hi = hour < 12 ? 'อรุณสวัสดิ์' : hour < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น';
  return p ? { face: p.avatar, html: `${hi} <b></b>! วันนี้เล่นอะไรดีจ๊ะ?`, name: p.name, speak: `${hi} ${p.name} วันนี้เล่นอะไรดีจ๊ะ` }
           : { face: '🐻', html: 'สวัสดีจ้า! วันนี้เล่นอะไรดี?', name: '', speak: 'สวัสดีจ้า วันนี้เล่นอะไรดี' };
}
function updateGreeting() {
  const g = greeting();
  $('mascot').textContent = g.face;
  $('greet').innerHTML = g.html;
  const b = $('greet').querySelector('b');
  if (b) b.textContent = g.name; // name inserted as text, never as HTML
}
// menu cards and the age switch follow the current player's age group
function renderMenu() {
  const a = age();
  document.body.classList.toggle('age-big', a === 'big');
  document.querySelectorAll('.game-card[data-game]').forEach((card) => {
    card.replaceChildren(el('span', { className: 'big', textContent: iconOf(card.dataset.game) }),
      el('span', { className: 'lbl', textContent: titleOf(card.dataset.game) }));
  });
  $('ageSwitch').replaceChildren(...Object.entries(AGES).map(([key, g]) => {
    const b = el('button', { className: 'age-tab' + (key === a ? ' sel' : ''), ariaLabel: `เกมสำหรับ ${g.label}` },
      [el('span', { textContent: g.icon }), el('span', { textContent: g.label })]);
    b.onclick = () => {
      if (!me() || key === age()) return;
      me().age = key; savePlayers(); renderMenu();
      say(`เกมสำหรับเด็ก ${g.say}`);
      confetti(lastTouch.x, lastTouch.y, 12, { spread: 100 });
    };
    return b;
  }));
}
function showMenu() { stopAll(); session = null; show('menu'); updateGreeting(); renderMenu(); }

function showLevels(name) {
  if (!me()) return showPlayers();
  stopAll();
  currentGame = name;
  const g = games[name], p = gp(name);
  show('levels', titleOf(name));
  say(titleOf(name));
  // the level to play next gets a gentle pulse
  const nextLv = Array.from({ length: LEVELS }, (_, i) => i + 1).find((lv) => lv <= p.unlocked && !p.best[lv]);
  $('levelGrid').replaceChildren(...Array.from({ length: LEVELS }, (_, i) => {
    const lv = i + 1, isLocked = lv > p.unlocked, best = p.best[lv] || 0;
    const b = el('button', { className: 'level-btn' + (isLocked ? ' locked' : '') + (lv === nextLv ? ' next' : '') }, [
      el('span', { className: 'num', textContent: isLocked ? '🔒' : lv }),
      el('span', { className: 'lvl-text' }, [
        el('span', { className: 'lvl-stars', textContent: isLocked ? '🔒🔒🔒' : '⭐'.repeat(best) + '☆'.repeat(3 - best) }),
        el('span', { className: 'lvl-desc', textContent: `ด่าน ${lv} · ${g.levels[age()][i].d}` }),
      ]),
    ]);
    b.onclick = () => { if (isLocked) { sfxBad(); say('ผ่านด่านก่อนหน้าก่อนนะ'); } else { say(`ด่าน${THAI_NUM[lv]}`); startLevel(name, lv); } };
    return b;
  }));
}

function startLevel(name, level) {
  stopAll();
  currentGame = name;
  session = { game: name, level, q: 0, mistakes: 0, last: null };
  show('game', titleOf(name));
  nextQuestion(true);
}

function nextQuestion(first) {
  renderDots();
  const g = games[session.game];
  if (session.game === 'memory' && !first) return; // memory: one board per level
  g.round(session.level);
}

function finishLevel() {
  const { game, level, mistakes } = session;
  const p = gp(game), s = starsFor(mistakes);
  p.best[level] = Math.max(p.best[level] || 0, s);
  if (level < LEVELS) p.unlocked = Math.max(p.unlocked, level + 1);
  saveProgress();
  sfxWin();
  const last = level === LEVELS;
  $('resultEmoji').textContent = last ? '🏆' : pick(['🎉', '🥳', '🎈', '🌈']);
  $('resultTitle').textContent = last ? 'ผ่านครบทุกด่านแล้ว!' : `ผ่านด่าน ${level} แล้ว!`;
  $('resultStars').replaceChildren(...[0, 1, 2].map((i) => {
    const st = el('span', { textContent: '⭐', className: i < s ? '' : 'off' });
    st.style.animationDelay = `${0.25 + i * 0.35}s`;
    if (i < s) later(() => tone(660 + i * 180, 0.15, 0, 'triangle'), 450 + i * 350);
    return st;
  }));
  later(() => confetti(0, 0, s === 3 ? 60 : 30, { rain: true }), 200);
  $('resultText').textContent = mistakes === 0 ? 'ไม่ผิดเลยสักข้อ เก่งมาก!' : `ตอบผิด ${mistakes} ครั้ง ลองใหม่ให้ได้ 3 ดาวนะ`;
  $('nextLevelBtn').classList.toggle('hidden', last);
  show('result', titleOf(game));
  say(last ? 'ยอดเยี่ยม ผ่านครบทุกด่านแล้ว' : `เก่งมาก ผ่านด่าน${THAI_NUM[level]}แล้ว`);
}

// ---------- voice & sound settings ----------
const PITCH_PRESETS = [['🐭', 'เสียงเล็ก', 1.7], ['🙂', 'ปกติ', 1.2], ['🐻', 'เสียงทุ้ม', 0.7]];
const RATE_PRESETS = [['🐢', 'ช้า', 0.65], ['🐇', 'ปกติ', 0.85], ['🚀', 'เร็ว', 1.15]];
const SAMPLE = 'สวัสดีจ้า มาเล่นเกมด้วยกันนะ';

function presetRow(id, presets, key) {
  $(id).replaceChildren(...presets.map(([icon, label, val]) => {
    const b = el('button', { className: 'preset' + (Math.abs(voiceCfg[key] - val) < 0.05 ? ' sel' : '') },
      [el('span', { className: 'pi', textContent: icon }), el('span', { textContent: label })]);
    b.onclick = () => { voiceCfg[key] = val; saveVoice(); syncSettings(); say(SAMPLE, true); };
    return b;
  }));
}
function renderVoiceList() {
  const box = $('voiceList');
  if (!('speechSynthesis' in window) || !thaiVoices.length) {
    box.replaceChildren(el('p', { className: 'note', textContent: '⚠️ เครื่องนี้ยังไม่มีเสียงพูดภาษาไทย ลองติดตั้งเสียงภาษาไทยในการตั้งค่าเครื่อง (การช่วยการเข้าถึง → เนื้อหาที่อ่านออกเสียง หรือ Text-to-speech)' }));
    return;
  }
  box.replaceChildren(...thaiVoices.map((v, i) => {
    const sel = thaiVoice && v.voiceURI === thaiVoice.voiceURI;
    const b = el('button', { className: 'voice-opt' + (sel ? ' sel' : '') },
      [el('span', { textContent: sel ? '🔘' : '⚪' }), el('span', { className: 'vn', textContent: v.name || `เสียงที่ ${i + 1}` })]);
    b.onclick = () => { voiceCfg.voiceURI = v.voiceURI; thaiVoice = v; saveVoice(); renderVoiceList(); say(SAMPLE, true); };
    return b;
  }));
}
function syncSettings() {
  presetRow('pitchPresets', PITCH_PRESETS, 'pitch');
  presetRow('ratePresets', RATE_PRESETS, 'rate');
  $('pitchRange').value = voiceCfg.pitch; $('pitchVal').textContent = voiceCfg.pitch.toFixed(1);
  $('rateRange').value = voiceCfg.rate; $('rateVal').textContent = voiceCfg.rate.toFixed(2);
  $('sfxRange').value = voiceCfg.sfxVol; $('sfxVal').textContent = `${Math.round(voiceCfg.sfxVol * 100)}%`;
  $('speechToggle').checked = voiceCfg.speech;
  $('sfxToggle').checked = voiceCfg.sfx;
  $('voiceBlock').classList.toggle('off', !voiceCfg.speech);
  $('sfxBlock').classList.toggle('off', !voiceCfg.sfx);
}
function showSettings() {
  stopAll();
  show('settings', 'ตั้งค่าเสียง');
  $('homeBtn').classList.toggle('hidden', !me());
  if (!soundOn) { soundOn = true; store.set('sound', true); updateSoundBtn(); }
  loadVoice(); renderVoiceList(); syncSettings();
}
// sliders: update live, speak a sample when the finger lets go
for (const [id, key] of [['pitchRange', 'pitch'], ['rateRange', 'rate']]) {
  $(id).addEventListener('input', (e) => { voiceCfg[key] = Number(e.target.value); saveVoice(); syncSettings(); });
  $(id).addEventListener('change', () => say(SAMPLE, true));
}
$('sfxRange').addEventListener('input', (e) => { voiceCfg.sfxVol = Number(e.target.value); saveVoice(); syncSettings(); });
$('sfxRange').addEventListener('change', () => sfxGood());
$('speechToggle').onchange = (e) => { voiceCfg.speech = e.target.checked; saveVoice(); syncSettings(); if (voiceCfg.speech) say(SAMPLE); };
$('sfxToggle').onchange = (e) => { voiceCfg.sfx = e.target.checked; saveVoice(); syncSettings(); sfxGood(); };
$('testVoiceBtn').onclick = () => say(SAMPLE, true);
$('testSfxBtn').onclick = () => sfxWin();
$('resetVoiceBtn').onclick = () => { voiceCfg = { ...VOICE_DEFAULTS }; saveVoice(); loadVoice(); renderVoiceList(); syncSettings(); say(SAMPLE, true); };
$('settingsCard').onclick = showSettings;

// ---------- wiring ----------
// soft click for every menu/navigation button
document.addEventListener('click', (e) => {
  if (e.target.closest('.game-card, .level-btn:not(.locked), .btn, .icon-btn, .player-chip, .avatar-pick button, .rank-row, .mascot-face')) sfxTap();
}, true);
$('mascot').onclick = () => {
  const m = $('mascot');
  m.style.animation = 'none'; void m.offsetWidth; m.style.animation = '';
  m.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.25) rotate(-10deg)' }, { transform: 'scale(1)' }], { duration: 400 });
  say(greeting().speak);
  confetti(lastTouch.x, lastTouch.y, 10, { spread: 90 });
};
document.querySelectorAll('.game-card[data-game]').forEach((b) => (b.onclick = () => showLevels(b.dataset.game)));
$('rankCard').onclick = showPlayers;
$('playerBtn').onclick = showPlayers;
$('addPlayerBtn').onclick = addPlayer;
$('nameInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') addPlayer(); });
$('homeBtn').onclick = () => (me() ? showMenu() : showPlayers());
$('nextLevelBtn').onclick = () => startLevel(session.game, session.level + 1);
$('replayBtn').onclick = () => startLevel(session.game, session.level);
$('levelsBtn').onclick = () => showLevels(session.game);
$('soundBtn').onclick = () => { soundOn = !soundOn; store.set('sound', soundOn); updateSoundBtn(); };
if (!me() && players.length) currentId = players[0].id;
players.forEach((p) => { p.age ||= 'small'; }); // saves from before age groups -> 3-6
updateStars(); updateSoundBtn(); updateGreeting(); renderMenu();
if (!me()) showPlayers();

// ---------- PWA ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
let deferredPrompt;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault(); deferredPrompt = e; $('installBtn').classList.remove('hidden');
});
$('installBtn').onclick = async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt(); await deferredPrompt.userChoice;
  deferredPrompt = null; $('installBtn').classList.add('hidden');
};
