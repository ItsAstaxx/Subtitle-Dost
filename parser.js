const toMs = t => { const p = t.trim().replace(',', '.').split(':').map(Number); return Math.round(p.reduce((a, v) => a * 60 + v, 0) * 1000); };
const stamp = (ms, sep) => new Date(ms).toISOString().slice(11, 23).replace('.', sep);
const assTime = ms => stamp(ms, '.').slice(1, 11);

export function parse(raw, fmt) {
  const src = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const cues = [], parts = [];            // parts: fixed strings + cue numbers
  const add = (text, start, end, wrap = t => t) => {
    parts.push(cues.length); cues.push({ text, start, end, wrap });
  };
  if (fmt === 'ass' || fmt === 'ssa') {
    for (const line of src.split('\n')) {
      const m = line.match(/^(Dialogue:(?:[^,]*,){9})(.*)$/);
      if (!m) { parts.push(line + '\n'); continue; }
      const f = m[1].split(',');
      const tags = m[2].match(/^(\{[^}]*\})*/)[0];
      const text = m[2].slice(tags.length).replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n');
      if (!text.trim() || /\\p[1-9]/.test(tags)) { parts.push(line + '\n'); continue; }
      parts.push(m[1] + tags);
      add(text, toMs(f[1]), toMs(f[2]), t => t.replace(/\n/g, '\\N'));
      parts.push('\n');
    }
  } else if (fmt === 'txt') {
    src.split('\n').forEach((l, i) => { if (l.trim()) add(l, i * 3000, i * 3000 + 2800); else parts.push(l); parts.push('\n'); });
  } else {
    for (const block of src.split(/(\n{2,})/)) {
      const lines = block.split('\n'), t = lines.findIndex(l => l.includes('-->'));
      const text = t < 0 ? '' : lines.slice(t + 1).join('\n');
      if (!text.trim()) { parts.push(block); continue; }
      const [a, b] = lines[t].split('-->');
      parts.push(lines.slice(0, t + 1).join('\n') + '\n');
      add(text.replace(/\n+$/, ''), toMs(a), toMs(b.trim().split(/\s+/)[0]));
      if (text.endsWith('\n')) parts.push('\n');
    }
  }
  return { cues, parts, fmt: fmt === 'ssa' ? 'ass' : fmt };
}

export function build(doc, tr, out) {
  const val = i => tr[i] || doc.cues[i].text;
  if (out === doc.fmt) return doc.parts.map(p => typeof p === 'number' ? doc.cues[p].wrap(val(p)) : p).join('');
  const all = doc.cues.map((c, i) => ({ ...c, t: val(i) }));
  if (out === 'txt') return all.map(c => c.t).join('\n');
  if (out === 'srt') return all.map((c, i) => `${i + 1}\n${stamp(c.start, ',')} --> ${stamp(c.end, ',')}\n${c.t}\n`).join('\n');
  if (out === 'vtt') return 'WEBVTT\n\n' + all.map(c => `${stamp(c.start, '.')} --> ${stamp(c.end, '.')}\n${c.t}\n`).join('\n');
  return '[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize\nStyle: Default,Arial,20\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n' +
    all.map(c => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${c.t.replace(/\n/g, '\\N')}`).join('\n');
}
