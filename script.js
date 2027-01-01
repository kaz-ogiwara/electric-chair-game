'use strict';

const csvFile = 'electric_chair_game.csv';
const $ = selector => document.querySelector(selector);
const charts = $('#charts'), dateSelect = $('#date-select');
const detail = $('#detail'), intro = $('#intro');
const localFile = location.protocol === 'file:';
const roundLabel = d => '第' + d.match_number + '試合　' + d.round_number + '回' + (d.half === 'top' ? '表' : '裏');
const dateLabel = date => date.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1年$2月$3日');
const outcome = d => d.result === 'shocked' ? '電流' : '回避';
const chairNumber = n => /^(?:[1-9]|1[0-2])$/.test(n) ? Number(n) : null;

// カンマ、改行、二重引用符を含むフィールドにも対応。
function parseCSV(text) {
  const rows = [];
  let fields = [], value = '', quoted = false;
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n') + '\n';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i+1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n')) {
      fields.push(value.trim());
      value = '';
      if (c === '\n') {
        if (fields.some(Boolean)) rows.push(fields);
        fields = [];
      }
    } else value += c;
  }
  const keys = rows.shift();
  return rows.map(row => Object.fromEntries(keys.map((key,i) => [key, row[i] || ''])));
}

function prepare(text) {
  const data = parseCSV(text).map(d => ({
    ...d, trap_chair: chairNumber(d.trap_chair), chosen_chair: chairNumber(d.chosen_chair)
  })).filter(d => d.air_date && d.match_number && d.round_number &&
    ['top','bottom'].includes(d.half) && ['safe','shocked'].includes(d.result) &&
    (d.trap_chair || d.chosen_chair));
  data.sort((a,b) => a.air_date.localeCompare(b.air_date) ||
    a.match_number - b.match_number || a.round_number - b.round_number ||
    Number(a.half === 'bottom') - Number(b.half === 'bottom'));
  if (!data.length) throw new Error('No valid turns');
  return data;
}

function svg(parent, kind, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', kind);
  for (const [key,val] of Object.entries(attrs)) el.setAttribute(key, val);
  parent.append(el);
  return el;
}

const dates = new Map();
const pairs = new Map();
const labels = {trap: '仕掛けた席', seat: '座った席'};
const shortDate = s => s.replaceAll('-', '.');
let pinned = null;
let shown = null;
let leaveTimer = null;
let active = null;

function addText(parent, tag, value) {
  const item = document.createElement(tag);
  item.textContent = value;
  parent.append(item);
  return item;
}

function listDates(data) {
  const matches = new Map();
  dates.set('all', data);
  for (const d of data) {
    if (!dates.has(d.air_date)) {
      dates.set(d.air_date, []);
      matches.set(d.air_date, new Map());
    }
    dates.get(d.air_date).push(d);
    const day = matches.get(d.air_date);
    if (!day.has(d.match_number)) {
      const people = [d.seated_player, d.trap_setter];
      if (d.half === 'bottom') people.reverse();
      day.set(d.match_number, people.join(' vs '));
    }
  }
  for (const [date, turns] of dates) {
    const label = date === 'all' ? '全放送日' : shortDate(date);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.value = date;
    btn.setAttribute('aria-label', label + '、' + turns.length + 'ターン');
    addText(btn, 'span', label);
    addText(btn, 'span', turns.length);
    $('#date-list').append(btn);
    dateSelect.add(new Option(label, date));
  }
  let count = 0;
  for (const [date,day] of matches) {
    count += day.size;
    addText($('#match-list'), 'dt', dateLabel(date));
    for (const vs of day.values()) addText($('#match-list'), 'dd', vs);
  }
  $('#coverage').textContent = dateLabel(data[0].air_date) + 'から' + dateLabel(data.at(-1).air_date) +
    'までに放送された12脚ルールの' + count + '試合、計' + data.length + 'ターンが対象です。';
}

function showDate(date) {
  hideDetail();
  dateSelect.value = date;
  for (const btn of $('#date-list').children) btn.setAttribute('aria-pressed', String(btn.value === date));
  const data = dates.get(date);
  const series = {trap:[], seat:[]};
  for (const kind of Object.keys(series)) {
    series[kind] = Array.from({length:12}, () => []);
  }
  // 不明な側だけを省き、判明している側は時系列を保ったまま追加。
  for (const d of data) {
    if (d.trap_chair) series.trap[d.trap_chair - 1].push(d);
    if (d.chosen_chair) series.seat[d.chosen_chair - 1].push(d);
  }
  // 同じ回数が同じ長さになるよう、2つの図で目盛りを合わせる。
  const max = Math.max(10, ...[...series.trap, ...series.seat].map(column => column.length));
  pairs.clear();
  draw('trap', series.trap, max);
  draw('seat', series.seat, max);
}
$('#date-list').addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (btn) showDate(btn.value);
});
dateSelect.addEventListener('change', () => showDate(dateSelect.value));

function draw(kind, columns, max) {
  const dial = $('#' + kind + '-chart');
  const grid = dial.querySelector('.grid');
  const bars = dial.querySelector('.gauges');
  grid.replaceChildren();
  bars.replaceChildren();
  const step = 209 / max;
  const h = Math.min(14, step * .74);
  const w = 51;
  svg(grid, 'circle', {r:389, class:'rim'});
  for (let i=0; i<120; i++) {
    const major = i % 10 === 0;
    svg(grid, 'line', {
      x1:0, y1:-389, x2:0, y2:major ? -377 : i % 5 === 0 ? -380 : -384,
      transform:'rotate(' + i*3 + ')', class:major ? 'tick major' : 'tick'
    });
  }
  columns.forEach((history, i) => {
    const chair = i + 1;
    // 真上の12番を0度として、時計回りに30度ずつ回転。
    const angle = 30 * (chair % 12);
    const rotation = 'rotate(' + angle + ')';
    const frame = svg(grid, 'g', {transform:rotation});
    const group = svg(bars, 'g', {transform:rotation});
    svg(frame,'line',{x1:0,y1:-112,x2:0,y2:-332,transform:'rotate(15)',class:'division'});
    svg(frame,'text',{
      'text-anchor':'middle', transform:'translate(0 -351) rotate(' + (-angle) + ')', y:12
    }).textContent = chair;
    for (let j=0; j<max; j++) {
      const y = -114 - (j + .5) * step;
      const shape = {x:-w/2, y:y-h/2, width:w, height:h, rx:h/2, ry:h/2};
      const d = history[j];
      if (!d) {
        svg(frame, 'rect', {...shape,class:'slot'});
        continue;
      }
      const button = svg(group,'g',{
        class:'gauge ' + d.result, role:'button', tabindex:-1,
        'aria-pressed':'false', 'aria-controls':'detail',
        'aria-label': labels[kind] + ' ' + chair + '番、' + dateLabel(d.air_date) + '、' + roundLabel(d)
          + '、' + d.trap_setter + 'が仕掛け、' + d.seated_player + 'が座った記録、' + outcome(d)
      });
      svg(button,'rect',{x:-29, y:y-step/2, width:58, height:step, class:'hit-area'});
      svg(button,'rect',{...shape, class:'bar'});
      button.turn = d;
      if (!pairs.has(d)) pairs.set(d, []);
      pairs.get(d).push(button);
    }
  });
  bars.querySelector('.gauge')?.setAttribute('tabindex','0');
}

function highlight(d) {
  if (active === d) return;
  for (const item of pairs.get(active) || []) item.classList.remove('active');
  active = d;
  for (const item of pairs.get(d) || []) item.classList.add('active');
  charts.classList.toggle('highlighted', Boolean(d));
  for (const b of $('#date-list').children) b.classList.toggle('pointed', b.value === d?.air_date);
}

// ホバーと固定表示で同じパネルを使い、ゲージ間の移動では開き直さない。
function showDetail(button) {
  clearTimeout(leaveTimer);
  leaveTimer = null;
  const d = button?.turn ?? null;
  detail.classList.toggle('preview', Boolean(button && button !== pinned));
  highlight(d);
  if (shown === d) return;
  shown = d;
  detail.hidden = !d;
  if (!d) return;
  $('#detail-date').textContent = dateLabel(d.air_date) + '放送';
  $('#detail-title').textContent = roundLabel(d);
  $('#setter').textContent = d.trap_setter;
  $('#player').textContent = d.seated_player;
  $('#trap-number').textContent = d.trap_chair ? d.trap_chair + '番' : '不明';
  $('#seat-number').textContent = d.chosen_chair ? d.chosen_chair + '番' : '不明';
  $('#result').textContent = outcome(d);
  detail.classList.toggle('shocked', d.result === 'shocked');
  for (const row of detail.querySelectorAll('.play')) row.classList.toggle('shocked',d.result === 'shocked');
}

function pinDetail(button, keyboard=false) {
  pinned?.setAttribute('aria-pressed','false');
  pinned = button;
  pinned.setAttribute('aria-pressed','true');
  showDetail(pinned);
  if (keyboard) $('#detail .close').focus({preventScroll:true});
}

function hideDetail(restoreFocus=false) {
  const previous = pinned;
  previous?.setAttribute('aria-pressed','false');
  pinned = null;
  showDetail(null);
  if (restoreFocus) previous?.focus({preventScroll:true});
}

// 細いゲージ間でのちらつきを防ぎ、ホバーが終わったら固定中の記録に戻す。
function endPreview() {
  if (!shown || shown === pinned?.turn || leaveTimer !== null) return;
  leaveTimer = setTimeout(() => showDetail(pinned), 100);
}

document.addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse' || e.buttons || dragId !== null || intro.open) return;
  const button = e.target.closest('.gauge');
  if (button && button.turn === shown && leaveTimer === null) return;
  if (button) showDetail(button);
  else if (detail.contains(e.target)) {
    clearTimeout(leaveTimer);
    leaveTimer = null;
  } else endPreview();
});
document.documentElement.addEventListener('pointerleave', endPreview);

// 指を滑らせてゲージを選び、指を離した位置の詳細を開く。
let dragId = null, touched = null;
const gaugeAt = e => document.elementFromPoint(e.clientX,e.clientY)?.closest('.gauge');
charts.addEventListener('pointerdown', e => {
  const button = e.target.closest('.gauge');
  if (!button || e.pointerType === 'mouse' || !e.isPrimary) return;
  showDetail(pinned);
  dragId = e.pointerId;
  touched = button;
  charts.setPointerCapture(dragId);
  highlight(button.turn);
});
charts.addEventListener('pointermove', e => {
  if (e.pointerId !== dragId) return;
  const button = gaugeAt(e);
  if (button) { touched = button; highlight(button.turn); }
});
charts.addEventListener('pointerup', e => {
  if (e.pointerId !== dragId) return;
  const button = gaugeAt(e) || touched;
  dragId = touched = null;
  if (button) pinDetail(button);
});
function cancelDrag(e) {
  if (e.pointerId !== dragId) return;
  dragId = touched = null;
  showDetail(pinned);
}
charts.addEventListener('pointercancel', cancelDrag);
charts.addEventListener('lostpointercapture', cancelDrag);
charts.addEventListener('click', e => {
  // タッチとペンは pointerup で確定済み。後続の click では選び直さない。
  if (e.pointerType === 'touch' || e.pointerType === 'pen') return;
  const button = e.target.closest('.gauge');
  if (button) pinDetail(button);
});
charts.addEventListener('keydown', e => {
  const button = e.target.closest('.gauge');
  if (!button) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    pinDetail(button,true);
  } else if (e.key.startsWith('Arrow')) {
    e.preventDefault();
    const list = [...button.closest('.gauges').querySelectorAll('.gauge')];
    const delta = ['ArrowLeft','ArrowDown'].includes(e.key) ? -1 : 1;
    const next = list[(list.indexOf(button)+delta+list.length)%list.length];
    button.setAttribute('tabindex','-1');
    next.setAttribute('tabindex','0');
    next.focus();
  }
});
$('#detail .close').addEventListener('click', e => hideDetail(e.detail === 0));
document.addEventListener('pointerdown', e => {
  if (shown && !e.target.closest('#detail, .gauge')) hideDetail();
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && shown) hideDetail(true);
});
$('#intro-button').addEventListener('click', () => {
  hideDetail();
  intro.showModal();
  intro.querySelector('article').scrollTop = 0;
});
$('#intro .close').addEventListener('click', () => intro.close());
intro.addEventListener('click', e => { if (e.target === intro) intro.close(); });

let timeout;
function toast(message) {
  clearTimeout(timeout);
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  timeout = setTimeout(() => $('#toast').hidden = true, 2800);
}
const pageURL = new URL(location.href);
pageURL.pathname = pageURL.pathname.replace(/\/index\.html$/i, '/');
const shareText = encodeURIComponent(document.title + '\n' + pageURL.href);
for (const [id,base] of Object.entries({
  x:'https://x.com/intent/tweet?text=',
  line:'https://line.me/R/share?text=',
  bluesky:'https://bsky.app/intent/compose?text='
})) {
  const anchor = $('#share-' + id);
  anchor.href = localFile ? '#' : base + shareText;
  if (localFile) anchor.addEventListener('click', e => {
    e.preventDefault();
    toast('Webサーバーに設置すると共有できます。');
  });
}
$('#share-copy').addEventListener('click', async () => {
  if (localFile) return toast('Webサーバーに設置すると共有できます。');
  try {
    await navigator.clipboard.writeText(pageURL.href);
    toast('リンクをコピーしました。');
  } catch {
    const field = document.createElement('textarea');
    field.value = pageURL.href;
    field.style.cssText = 'position:fixed;top:-100px';
    document.body.append(field);
    field.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    field.remove();
    toast(ok ? 'リンクをコピーしました。' : 'アドレスバーのURLをコピーしてください。');
  }
});

async function init() {
  try {
    let text;
    if (localFile) text = offlineCSV;
    else {
      const response = await fetch(csvFile);
      if (!response.ok) throw new Error('CSV: ' + response.status);
      text = await response.text();
    }
    listDates(prepare(text));
    showDate('all');
  } catch (err) {
    console.error(err);
    charts.hidden = true;
    $('#error').hidden = false;
  }
}

// ファイルを直接開く場合のみ使用。Web上では同梱のCSVを読み込む。
const offlineCSV = `air_date,match_number,round_number,half,trap_setter,trap_chair,seated_player,chosen_chair,result
2024-06-12,1,1,top,山添寛,12,岡野陽一,12,shocked
2024-06-12,1,1,bottom,岡野陽一,12,山添寛,8,safe
2024-06-12,1,2,top,山添寛,10,岡野陽一,10,shocked
2024-06-12,1,2,bottom,岡野陽一,11,山添寛,11,shocked
2024-06-12,1,3,top,山添寛,10,岡野陽一,7,safe
2024-06-12,1,3,bottom,岡野陽一,11,山添寛,5,safe
2024-06-12,1,4,top,山添寛,3,岡野陽一,10,safe
2024-06-12,1,4,bottom,岡野陽一,12,山添寛,12,shocked
2024-06-12,1,5,top,山添寛,12,岡野陽一,1,safe
2024-06-12,1,5,bottom,岡野陽一,11,山添寛,12,safe
2024-06-12,1,6,top,山添寛,9,岡野陽一,11,safe
2024-06-12,1,6,bottom,岡野陽一,2,山添寛,6,safe
2024-06-12,1,7,top,山添寛,2,岡野陽一,4,safe
2024-06-12,1,7,bottom,岡野陽一,2,山添寛,3,safe
2024-06-12,1,8,top,山添寛,2,岡野陽一,9,safe
2024-06-19,1,1,top,みなみかわ,10,小宮浩信,11,safe
2024-06-19,1,1,bottom,小宮浩信,9,みなみかわ,6,safe
2024-06-19,1,2,top,みなみかわ,7,小宮浩信,5,safe
2024-06-19,1,2,bottom,小宮浩信,9,みなみかわ,12,safe
2024-06-19,1,3,top,みなみかわ,10,小宮浩信,8,safe
2024-06-19,1,3,bottom,小宮浩信,4,みなみかわ,3,safe
2024-06-19,1,4,top,みなみかわ,2,小宮浩信,4,safe
2024-06-19,1,4,bottom,小宮浩信,10,みなみかわ,7,safe
2024-06-19,1,5,top,みなみかわ,10,小宮浩信,9,safe
2024-06-19,1,5,bottom,小宮浩信,10,みなみかわ,10,shocked
2024-06-19,1,6,top,みなみかわ,10,小宮浩信,10,shocked
2024-06-19,1,6,bottom,小宮浩信,10,みなみかわ,10,shocked
2024-06-19,1,7,top,みなみかわ,10,小宮浩信,2,safe
2024-06-19,1,7,bottom,小宮浩信,10,みなみかわ,10,shocked
2024-06-19,2,1,top,小宮浩信,12,岡野陽一,11,safe
2024-06-19,2,1,bottom,岡野陽一,9,小宮浩信,12,safe
2024-06-19,2,2,top,小宮浩信,9,岡野陽一,8,safe
2024-06-19,2,2,bottom,岡野陽一,10,小宮浩信,10,shocked
2024-06-19,2,3,top,小宮浩信,7,岡野陽一,5,safe
2024-06-19,2,3,bottom,岡野陽一,9,小宮浩信,10,safe
2024-06-19,2,4,top,小宮浩信,6,岡野陽一,9,safe
2024-06-19,2,4,bottom,岡野陽一,7,小宮浩信,7,shocked
2024-06-19,2,5,top,小宮浩信,7,岡野陽一,6,safe
2024-06-19,2,5,bottom,岡野陽一,7,小宮浩信,7,shocked
2024-11-06,1,1,top,小籔千豊,10,田村淳,12,safe
2024-11-06,1,1,bottom,田村淳,10,小籔千豊,8,safe
2024-11-06,1,2,top,小籔千豊,11,田村淳,6,safe
2024-11-06,1,2,bottom,田村淳,9,小籔千豊,11,safe
2024-11-06,1,3,top,小籔千豊,10,田村淳,10,shocked
2024-11-06,1,3,bottom,田村淳,9,小籔千豊,10,safe
2024-11-06,1,4,top,小籔千豊,7,田村淳,7,shocked
2024-11-06,1,4,bottom,田村淳,7,小籔千豊,9,safe
2024-11-06,1,5,top,小籔千豊,7,田村淳,5,safe
2024-11-06,1,5,bottom,田村淳,1,小籔千豊,4,safe
2024-11-20,1,1,top,劇団ひとり,6,岡野陽一,12,safe
2024-11-20,1,1,bottom,岡野陽一,11,劇団ひとり,11,shocked
2024-11-20,1,2,top,劇団ひとり,10,岡野陽一,9,safe
2024-11-20,1,2,bottom,岡野陽一,11,劇団ひとり,2,safe
2024-11-20,1,3,top,劇団ひとり,5,岡野陽一,11,safe
2024-11-20,1,3,bottom,岡野陽一,6,劇団ひとり,6,shocked
2024-11-20,1,4,top,劇団ひとり,8,岡野陽一,8,shocked
2024-11-20,1,4,bottom,岡野陽一,6,劇団ひとり,6,shocked
2025-02-05,1,1,top,藤本敏史,12,千原ジュニア,12,shocked
2025-02-05,1,1,bottom,千原ジュニア,5,藤本敏史,12,safe
2025-02-05,1,2,top,藤本敏史,11,千原ジュニア,7,safe
2025-02-05,1,2,bottom,千原ジュニア,10,藤本敏史,10,shocked
2025-02-05,1,3,top,藤本敏史,11,千原ジュニア,6,safe
2025-02-05,1,3,bottom,千原ジュニア,9,藤本敏史,11,safe
2025-02-05,1,4,top,藤本敏史,8,千原ジュニア,8,shocked
2025-02-05,1,4,bottom,千原ジュニア,10,藤本敏史,10,shocked
2025-02-05,1,5,top,藤本敏史,9,千原ジュニア,10,safe
2025-02-05,1,5,bottom,千原ジュニア,9,藤本敏史,8,safe
2025-02-05,1,6,top,藤本敏史,9,千原ジュニア,4,safe
2025-02-05,1,6,bottom,千原ジュニア,9,藤本敏史,9,shocked
2025-03-12,1,1,top,東野幸治,12,今田耕司,9,safe
2025-03-12,1,1,bottom,今田耕司,12,東野幸治,8,safe
2025-03-12,1,2,top,東野幸治,12,今田耕司,10,safe
2025-03-12,1,2,bottom,今田耕司,11,東野幸治,6,safe
2025-03-12,1,3,top,東野幸治,7,今田耕司,12,safe
2025-03-12,1,3,bottom,今田耕司,1,東野幸治,7,safe
2025-03-12,1,4,top,東野幸治,3,今田耕司,4,safe
2025-03-12,1,4,bottom,今田耕司,5,東野幸治,3,safe
2025-03-12,1,5,top,東野幸治,11,今田耕司,2,safe
2025-03-12,1,5,bottom,今田耕司,5,東野幸治,1,safe
2025-03-12,1,6,top,東野幸治,11,今田耕司,5,safe
2025-03-19,1,1,top,岡野陽一,12,小籔千豊,10,safe
2025-03-19,1,1,bottom,小籔千豊,12,岡野陽一,11,safe
2025-03-19,1,2,top,岡野陽一,12,小籔千豊,8,safe
2025-03-19,1,2,bottom,小籔千豊,12,岡野陽一,5,safe
2025-03-19,1,3,top,岡野陽一,12,小籔千豊,7,safe
2025-03-19,1,3,bottom,小籔千豊,12,岡野陽一,12,shocked
2025-03-19,1,4,top,岡野陽一,9,小籔千豊,4,safe
2025-03-19,1,4,bottom,小籔千豊,12,岡野陽一,12,shocked
2025-03-19,1,5,top,岡野陽一,2,小籔千豊,9,safe
2025-03-19,1,5,bottom,小籔千豊,6,岡野陽一,2,safe
2025-03-19,1,6,top,岡野陽一,12,小籔千豊,12,shocked
2025-03-19,1,6,bottom,小籔千豊,12,岡野陽一,1,safe
2025-03-19,1,7,top,岡野陽一,6,小籔千豊,12,safe
2025-04-16,1,1,top,今田耕司,12,千原ジュニア,9,safe
2025-04-16,1,1,bottom,千原ジュニア,12,今田耕司,12,shocked
2025-04-16,1,2,top,今田耕司,11,千原ジュニア,7,safe
2025-04-16,1,2,bottom,千原ジュニア,11,今田耕司,10,safe
2025-04-16,1,3,top,今田耕司,6,千原ジュニア,11,safe
2025-04-16,1,3,bottom,千原ジュニア,12,今田耕司,6,safe
2025-04-16,1,4,top,今田耕司,8,千原ジュニア,12,safe
2025-04-16,1,4,bottom,千原ジュニア,3,今田耕司,4,safe
2025-04-16,1,5,top,今田耕司,3,千原ジュニア,2,safe
2025-04-30,1,1,top,小籔千豊,12,千原ジュニア,12,shocked
2025-04-30,1,1,bottom,千原ジュニア,12,小籔千豊,10,safe
2025-04-30,1,2,top,小籔千豊,9,千原ジュニア,8,safe
2025-04-30,1,2,bottom,千原ジュニア,11,小籔千豊,11,shocked
2025-04-30,1,3,top,小籔千豊,7,千原ジュニア,6,safe
2025-04-30,1,3,bottom,千原ジュニア,11,小籔千豊,12,safe
2025-04-30,1,4,top,小籔千豊,11,千原ジュニア,7,safe
2025-04-30,1,4,bottom,千原ジュニア,11,小籔千豊,11,shocked
2025-04-30,1,5,top,小籔千豊,4,千原ジュニア,4,shocked
2025-04-30,1,5,bottom,千原ジュニア,9,小籔千豊,9,shocked
2025-11-26,1,1,top,劇団ひとり,9,津田篤宏,12,safe
2025-11-26,1,1,bottom,津田篤宏,9,劇団ひとり,7,safe
2025-11-26,1,2,top,劇団ひとり,11,津田篤宏,9,safe
2025-11-26,1,2,bottom,津田篤宏,10,劇団ひとり,10,shocked
2025-11-26,1,3,top,劇団ひとり,10,津田篤宏,10,shocked
2025-11-26,1,3,bottom,津田篤宏,8,劇団ひとり,11,safe
2025-11-26,1,4,top,劇団ひとり,10,津田篤宏,10,shocked
2025-11-26,1,4,bottom,津田篤宏,5,劇団ひとり,5,shocked
2026-01-07,1,1,top,森田哲矢,9,山添寛,8,safe
2026-01-07,1,1,bottom,山添寛,10,森田哲矢,12,safe
2026-01-07,1,2,top,森田哲矢,7,山添寛,5,safe
2026-01-07,1,2,bottom,山添寛,11,森田哲矢,10,safe
2026-01-07,1,3,top,森田哲矢,11,山添寛,9,safe
2026-01-07,1,3,bottom,山添寛,6,森田哲矢,11,safe
2026-01-07,1,4,top,森田哲矢,7,山添寛,7,shocked
2026-01-07,1,4,bottom,山添寛,7,森田哲矢,7,shocked
2026-01-07,1,5,top,森田哲矢,6,山添寛,6,shocked
2026-01-07,1,5,bottom,山添寛,6,森田哲矢,6,shocked
2026-01-07,1,6,top,森田哲矢,7,山添寛,7,shocked
2026-12-30,1,1,top,ジェシー,9,野々村友紀子,12,safe
2026-12-30,1,1,bottom,野々村友紀子,11,ジェシー,11,shocked
2026-12-30,1,2,top,ジェシー,11,野々村友紀子,10,safe
2026-12-30,1,2,bottom,野々村友紀子,11,ジェシー,6,safe
2026-12-30,1,3,top,ジェシー,8,野々村友紀子,7,safe
2026-12-30,1,3,bottom,野々村友紀子,5,ジェシー,8,safe
2026-12-30,1,4,top,ジェシー,11,野々村友紀子,11,shocked
2026-12-30,1,4,bottom,野々村友紀子,11,ジェシー,9,safe
2026-12-30,1,5,top,ジェシー,11,野々村友紀子,11,shocked
2026-12-30,1,5,bottom,野々村友紀子,3,ジェシー,2,safe
2026-12-30,1,6,top,ジェシー,5,野々村友紀子,1,safe
2026-12-30,1,6,bottom,野々村友紀子,4,ジェシー,3,safe
2026-12-30,1,7,top,ジェシー,11,野々村友紀子,11,shocked
2026-12-30,2,1,top,長州力,10,山田孝之,10,shocked
2026-12-30,2,1,bottom,山田孝之,10,長州力,10,shocked
2026-12-30,2,2,top,長州力,7,山田孝之,12,safe
2026-12-30,2,2,bottom,山田孝之,8,長州力,8,shocked
2026-12-30,2,3,top,長州力,10,山田孝之,10,shocked
2026-12-30,2,3,bottom,山田孝之,9,長州力,8,safe
2026-12-30,2,4,top,長州力,11,山田孝之,11,shocked
2026-12-30,3,1,top,小籔千豊,12,伊沢拓司,9,safe
2026-12-30,3,1,bottom,伊沢拓司,11,小籔千豊,8,safe
2026-12-30,3,2,top,小籔千豊,11,伊沢拓司,12,safe
2026-12-30,3,2,bottom,伊沢拓司,10,小籔千豊,11,safe
2026-12-30,3,3,top,小籔千豊,6,伊沢拓司,10,safe
2026-12-30,3,3,bottom,伊沢拓司,5,小籔千豊,5,shocked
2026-12-30,3,4,top,小籔千豊,4,伊沢拓司,6,safe
2026-12-30,3,4,bottom,伊沢拓司,4,小籔千豊,7,safe
2026-12-30,3,5,top,小籔千豊,4,伊沢拓司,1,safe
2026-12-30,3,5,bottom,伊沢拓司,3,小籔千豊,2,safe
2026-12-30,3,6,top,小籔千豊,5,伊沢拓司,4,safe`;

init();
