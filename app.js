import { parse, build } from './parser.js';
const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.2/dist/transformers.min.js';
const MODEL = 'Xenova/opus-mt-en-hi';
const $ = id => document.getElementById(id);

// Devanagari -> Roman (Hinglish lipi)
const pair = s => Object.fromEntries(s.split(' ').map(x => x.split(':')));
const C = pair('क:k ख:kh ग:g घ:gh ङ:n च:ch छ:chh ज:j झ:jh ञ:n ट:t ठ:th ड:d ढ:dh ण:n त:t थ:th द:d ध:dh न:n प:p फ:ph ब:b भ:bh म:m य:y र:r ल:l व:v श:sh ष:sh स:s ह:h');
const V = pair('अ:a आ:aa इ:i ई:ee उ:u ऊ:oo ऋ:ri ए:e ऐ:ai ओ:o औ:au ऑ:o');
const M = pair('ा:aa ि:i ी:ee ु:u ू:oo ृ:ri े:e ै:ai ो:o ौ:au ॉ:o');
const FIX = pair('नहीं:nahi मैं:main में:mein हूँ:hoon हूं:hoon यह:yeh वह:woh ये:ye वो:woh क्या:kya');

function word(w) {
  if (FIX[w]) return FIX[w];
  const p = [], ch = [...w.normalize('NFD')];
  for (let i = 0; i < ch.length; i++) {
    const x = ch[i], last = p.at(-1);
    if (C[x]) {
      let c = C[x];
      if (ch[i + 1] === '\u093c') { c = { 'ज': 'z', 'फ': 'f', 'ड': 'r', 'ढ': 'rh' }[x] || c; i++; }
      p.push({ c, v: 'a', inh: true, n: '' });
    } else if (V[x]) p.push({ c: '', v: V[x], n: '' });
    else if (M[x] && last) { last.v = M[x]; last.inh = false; }
    else if (x === '\u094d' && last) { last.v = ''; last.inh = false; }
    else if ((x === 'ं' || x === 'ँ') && last) last.n = 'n';
  }
  const end = p.at(-1);
  if (!end) return w;
  if (p.length > 1 && !end.n) {
    if (end.inh) end.v = '';
    else if (end.v === 'aa') end.v = 'a';
    else if (end.v === 'ee') end.v = 'i';
  }
  for (let i = p.length - 2; i > 0; i--)
    if (p[i].inh && !p[i].n && p[i - 1].v && p[i + 1].c && p[i + 1].v) p[i].v = '';
  return p.map(s => s.c + s.v + s.n).join('');
}
const roman = t => t.replace(/[\u0900-\u0963\u0971-\u097f]+/g, word).replace(/।/g, '.');

let engine, doc, job, tr = [], undo = [], redo = [], busy = false, stop = false;
const say = m => $('status').textContent = m;

['Hindi (देवनागरी)', 'Hinglish (Roman)'].forEach(x => $('style').add(new Option(x)));
$('model').add(new Option('CPU: English to Hindi (approx. 120 MB)'));
$('gloss').placeholder = 'Output mein badlav, har line mein ek: galat=sahi';
const net = () => $('net').textContent = navigator.onLine ? '● Online' : '● Offline';
addEventListener('online', net); addEventListener('offline', net); net();
$('gloss').value = localStorage.getItem('gloss') || '';
$('gloss').oninput = e => localStorage.setItem('gloss', e.target.value);
navigator.serviceWorker?.register('sw.js');
navigator.storage?.persist?.();

$('load').onclick = async () => {
  $('load').disabled = true;
  try {
    const { pipeline, env } = await import(LIB);
    env.allowLocalModels = false;
    env.backends.onnx.wasm.numThreads = 1;
    engine = await pipeline('translation', MODEL, {
      device: 'wasm', dtype: 'q8',
      progress_callback: p => { if (p.status === 'progress') { say(`${p.file}: ${Math.round(p.progress)}%`); $('prog').value = p.progress / 100; } }
    });
    say('CPU model ready. Ab subtitle translate karo.');
  } catch (e) { say('Model load fail: ' + e.message); $('load').disabled = false; }
};

// IndexedDB history
const db = new Promise((ok, no) => {
  const r = indexedDB.open('subdost', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('jobs', { keyPath: 'id' });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const store = async (mode, fn) => {
  const d = await db;
  return new Promise(ok => { const q = fn(d.transaction('jobs', mode).objectStore('jobs')); q.onsuccess = () => ok(q.result); });
};
const save = () => job && store('readwrite', s => s.put({ ...job, tr }));

async function history() {
  const list = await store('readonly', s => s.getAll());
  $('history').replaceChildren(...list.reverse().map(j => {
    const li = document.createElement('li'), open = document.createElement('button'), del = document.createElement('button');
    open.textContent = `${j.name} (${j.tr.filter(Boolean).length} lines)`;
    open.onclick = () => !busy && openJob(j);
    del.textContent = 'Delete';
    del.onclick = async () => { if (busy || !confirm('Delete karein?')) return; await store('readwrite', s => s.delete(j.id)); history(); };
    li.append(open, del); return li;
  }));
}
history();

function openJob(j) {
  job = j; doc = parse(j.raw, j.ext); tr = doc.cues.map((_, i) => j.tr[i] || '');
  undo = []; redo = []; $('fmt').value = doc.fmt; render();
  say(`${j.name}: ${doc.cues.length} lines`);
}
$('file').onchange = async e => {
  const f = e.target.files[0]; if (!f || busy) return;
  openJob({ id: Date.now(), name: f.name, ext: f.name.split('.').pop().toLowerCase(), raw: await f.text(), tr: [] });
  await save(); history(); e.target.value = '';
};

const snap = () => { undo.push([...tr]); if (undo.length > 50) undo.shift(); redo = []; };
const step = (from, to) => { if (busy || !from.length) return; to.push(tr); tr = from.pop(); render(); save(); };
$('undo').onclick = () => step(undo, redo);
$('redo').onclick = () => step(redo, undo);

function render() {
  $('rows').replaceChildren(...doc.cues.map((c, i) => {
    const row = document.createElement('div'); row.className = 'row';
    const head = document.createElement('label'); head.className = 'time';
    const box = document.createElement('input'); box.type = 'checkbox'; box.value = i;
    head.append(box, ` ${i + 1}  ${new Date(c.start).toISOString().slice(11, 19)}`);
    const a = document.createElement('textarea'); a.value = c.text; a.readOnly = true;
    const b = document.createElement('textarea'); b.value = tr[i]; b.className = 'out'; b.id = 'o' + i;
    b.onchange = () => { snap(); tr[i] = b.value; save(); };
    row.append(head, a, b); return row;
  }));
}

async function translate(text) {
  const clean = text.replace(/<[^>]*>/g, '');
  // dialogue wali "-" lines alag rakho, baaki ko ek sentence banao
  const parts = /^\s*-/.test(clean) ? clean.split('\n') : [clean.replace(/\n/g, ' ')];
  const out = [];
  for (const part of parts) {
    const dash = /^\s*-\s*/.test(part) ? '- ' : '';
    const [r] = await engine(part.replace(/^\s*-\s*/, ''), { max_new_tokens: 128 });
    out.push(dash + r.translation_text.trim());
  }
  let v = out.join('\n');
  if ($('style').value.startsWith('Hinglish')) v = roman(v);
  for (const line of $('gloss').value.split('\n')) {
    const [from, to] = line.split('=');
    if (from?.trim() && to !== undefined) v = v.replaceAll(from.trim(), to.trim());
  }
  return v;
}

async function run(ids) {
  if (busy) return;
  if (!engine || !doc) return say('Model load karo aur subtitle import karo.');
  if (!ids.length) return say('Koi line pending/selected nahi hai.');
  busy = true; stop = false; snap(); let done = 0;
  try {
    for (const i of ids) {
      if (stop) break;
      tr[i] = await translate(doc.cues[i].text); $('o' + i).value = tr[i];
      $('prog').value = ++done / ids.length; say(`${done} / ${ids.length} lines`);
      if (done % 5 === 0) await save();
    }
    say(stop ? 'Ruk gaya. Translate pending se resume karo.' : 'Ho gaya.');
  } catch (e) { say('Error: ' + e.message); }
  await save(); busy = false; history();
}
$('go').onclick = () => run(tr.flatMap((v, i) => v ? [] : [i]));
$('sel').onclick = () => run([...document.querySelectorAll('#rows input:checked')].map(x => +x.value));
$('stop').onclick = () => { stop = true; };

$('export').onclick = () => {
  if (!doc) return;
  const out = $('fmt').value, a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([build(doc, tr, out)], { type: 'text/plain;charset=utf-8' }));
  a.download = job.name.replace(/\.\w+$/, '') + '.hi.' + out; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
