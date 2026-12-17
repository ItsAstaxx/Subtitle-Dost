import { parse, build } from './parser.js';
const LIB = 'https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.79/+esm';
const $ = id => document.getElementById(id);
const STYLES = {
  'Casual Indian Hinglish': 'everyday Hinglish in Roman letters only',
  'Mumbai Local Hinglish': 'Mumbai tapori-flavoured Hinglish in Roman letters only',
  'Delhi Street Hinglish': 'Delhi street Hinglish in Roman letters only',
  'Natural Human Hindi': 'natural spoken Hindi in Devanagari',
  'Professional Hindi': 'polite professional Hindi in Devanagari',
  'Simple Hindi': 'very simple, easy Hindi in Devanagari',
  'Movie Dub Style': 'dramatic Hindi film dubbing dialogue in Devanagari',
  'Web Series Conversation Style': 'raw, casual web series Hinglish in Roman letters only'
};
let engine, webllm, doc, job, tr = [], undo = [], redo = [], busy = false, stop = false;
const say = m => $('status').textContent = m;

Object.keys(STYLES).forEach(s => $('style').add(new Option(s)));
const net = () => $('net').textContent = navigator.onLine ? '● Online' : '● Offline';
addEventListener('online', net); addEventListener('offline', net); net();
$('gloss').value = localStorage.getItem('gloss') || '';
$('gloss').oninput = e => localStorage.setItem('gloss', e.target.value);
navigator.serviceWorker?.register('sw.js');
navigator.storage?.persist?.();

async function lib() {
  if (webllm) return;
  webllm = await import(LIB);
  webllm.prebuiltAppConfig.model_list.map(m => m.model_id)
    .filter(id => /^(gemma-2-2b-it|Qwen3-4B|Llama-3\.2-3B|Qwen2\.5-1\.5B-Instruct)-.*q4/.test(id))
    .sort((a, b) => b.startsWith('gemma') - a.startsWith('gemma'))
    .forEach(id => $('model').add(new Option(id)));
}
lib().catch(e => say('Library load nahi hui: ' + e.message));

$('load').onclick = async () => {
  if (!navigator.gpu) return say('Is browser mein WebGPU nahi hai. Latest Chrome/Edge try karo.');
  $('load').disabled = true;
  try {
    await lib();
    engine = await webllm.CreateMLCEngine($('model').value, { initProgressCallback: p => { say(p.text); $('prog').value = p.progress; } });
    say('Model ready. Ab offline bhi chalega.');
  } catch (e) { say('Model load fail: ' + e.message + ' (doosra model try karo)'); }
  $('load').disabled = false;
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

async function ask(ids) {
  const one = t => t.replace(/\n/g, ' / ');
  const first = ids[0], last = ids.at(-1);
  const before = doc.cues.slice(Math.max(0, first - 3), first).map((c, k) => {
    const i = Math.max(0, first - 3) + k; return `${one(c.text)} => ${one(tr[i])}`; }).join('\n');
  const after = doc.cues.slice(last + 1, last + 3).map(c => one(c.text)).join('\n');
  const prompt = `You are an expert Indian subtitle translator. Translate into ${STYLES[$('style').value]}.
Translate meaning, emotion, sarcasm and slang, never word by word. Keep lines short. Keep character names, " / " breaks and tags like <i>. Source language may be any; detect it.
Examples of tone: "Don't mess with me." = "Mere saath panga mat lena." (use Devanagari if asked).
Vocabulary:\n${$('gloss').value}
Earlier lines (context only):\n${before}
Coming lines (context only):\n${after}
Translate ONLY these. Reply one per line as [number] translation, nothing else:
${ids.map(i => `[${i + 1}] ${one(doc.cues[i].text)}`).join('\n')}`;
  const r = await engine.chat.completions.create({ messages: [{ role: 'user', content: prompt }], temperature: 0.4, max_tokens: 800 });
  const got = {};
  for (const m of r.choices[0].message.content.matchAll(/^\W*\[(\d+)\]\**\s*(.+)$/gm)) got[m[1] - 1] = m[2].trim().replace(/ \/ /g, '\n');
  return got;
}

async function run(ids) {
  if (busy) return;
  if (!engine || !doc) return say('Model load karo aur subtitle import karo.');
  if (!ids.length) return say('Koi line pending/selected nahi hai.');
  busy = true; stop = false; snap(); let done = 0, failed = 0;
  const put = (i, v) => { tr[i] = v; $('o' + i).value = v; };
  try {
    for (let n = 0; n < ids.length && !stop; n += 6) {
      const batch = ids.slice(n, n + 6), got = await ask(batch);
      for (const i of batch) {
        if (stop) break;
        const v = got[i] || (await ask([i]))[i];
        if (v) put(i, v); else failed++;
      }
      done += batch.length; $('prog').value = done / ids.length;
      say(`${Math.min(done, ids.length)} / ${ids.length} lines`); await save();
    }
    say(stop ? 'Ruk gaya. Translate pending se resume karo.' : `Ho gaya. ${failed} lines baaki.`);
  } catch (e) { say(stop ? 'Ruk gaya.' : 'Error: ' + e.message); }
  await save(); busy = false; history();
}
$('go').onclick = () => run(tr.flatMap((v, i) => v ? [] : [i]));
$('sel').onclick = () => run([...document.querySelectorAll('#rows input:checked')].map(x => +x.value));
$('stop').onclick = () => { stop = true; engine?.interruptGenerate(); };

$('export').onclick = () => {
  if (!doc) return;
  const out = $('fmt').value, a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([build(doc, tr, out)], { type: 'text/plain;charset=utf-8' }));
  a.download = job.name.replace(/\.\w+$/, '') + '.hi.' + out; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
