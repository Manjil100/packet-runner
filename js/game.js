/* game.js — Packet Runner's game loop, rendering, input and sound.
 * All address maths lives in subnet.js and levels.js. */
(function () {
  'use strict';

  const L = window.Levels;
  const $ = (s) => document.querySelector(s);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fmt = (n) => n.toLocaleString('en-NZ');

  const el = {
    app: $('#app'),
    arena: $('#arena'),
    track: $('#track'),
    packet: $('#packet'),
    packetIp: $('#packet-ip'),
    queue: $('#queue'),
    timer: $('#timer'),
    timerFill: $('#timer-fill'),
    lanes: $('#lanes'),
    banner: $('#banner'),
    floats: $('#floats'),
    score: $('#score'),
    combo: $('#combo'),
    levelNum: $('#level-num'),
    levelName: $('#level-name'),
    lives: $('#lives'),
    menu: $('#menu'),
    explain: $('#explain'),
    over: $('#over'),
    mute: $('#mute'),
    quit: $('#quit'),
    toast: $('#toast'),
  };

  const store = {
    get(k) {
      try { return localStorage.getItem(k); } catch { return null; }
    },
    set(k, v) {
      try { localStorage.setItem(k, v); } catch { /* ignore */ }
    },
  };

  /* ---------- sound: tiny Web Audio synth, no files ---------- */
  const Sound = {
    ctx: null,
    muted: store.get('pr-muted') === '1',
    tone(freq, dur, type = 'square', vol = 0.035, delay = 0) {
      if (this.muted) return;
      try {
        this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
        const t = this.ctx.currentTime + delay;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(vol, t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(gain).connect(this.ctx.destination);
        osc.start(t);
        osc.stop(t + dur + 0.02);
      } catch { /* audio unavailable */ }
    },
    good(combo) {
      const lift = Math.min(combo, 8) * 30;
      this.tone(620 + lift, 0.07);
      this.tone(930 + lift, 0.09, 'square', 0.035, 0.065);
    },
    bad() {
      this.tone(150, 0.28, 'sawtooth', 0.05);
      this.tone(110, 0.3, 'sawtooth', 0.04, 0.05);
    },
    level() {
      [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.1, 'triangle', 0.05, i * 0.08));
    },
  };
  const buzz = (pattern) => navigator.vibrate && navigator.vibrate(pattern);

  function renderMute() {
    el.mute.setAttribute('aria-pressed', Sound.muted);
    el.mute.setAttribute('aria-label', Sound.muted ? 'Unmute sound' : 'Mute sound');
  }
  el.mute.addEventListener('click', () => {
    Sound.muted = !Sound.muted;
    store.set('pr-muted', Sound.muted ? '1' : '0');
    renderMute();
  });
  renderMute();

  /* ---------- state ---------- */
  const G = {
    mode: 'menu', // menu | banner | playing | resolving | explain | over
    practice: false,
    level: 1,
    round: null,
    inLevel: 0,
    score: 0,
    combo: 0,
    maxCombo: 0,
    lives: 3,
    routed: 0,
    attempts: 0,
    packet: null,
    queue: [],
    elapsed: 0,
    duration: 7000,
    best: Number(store.get('pr-best')) || 0,
  };

  /* ---------- HUD ---------- */
  function renderHud() {
    el.score.textContent = fmt(G.score);
    const mult = L.multiplier(G.combo);
    el.combo.textContent = `×${mult}`;
    el.combo.classList.toggle('hot', mult > 1);
    el.levelNum.textContent = G.practice ? `Practice · level ${G.level}` : `Level ${G.level}`;
    el.levelName.textContent = G.round ? G.round.name : '';
    if (G.practice) {
      el.lives.className = 'lives infinite';
      el.lives.textContent = '∞';
      el.lives.setAttribute('aria-label', 'unlimited lives');
    } else {
      el.lives.className = 'lives';
      el.lives.innerHTML = [0, 1, 2].map((i) => `<i class="${i < G.lives ? '' : 'lost'}"></i>`).join('');
      el.lives.setAttribute('aria-label', `${G.lives} lives`);
    }
  }

  function renderProgress() {
    $('#progress').innerHTML = Array.from({ length: L.PER_LEVEL }, (_, i) => `<i class="${i < G.inLevel ? 'on' : ''}"></i>`).join('');
  }

  function bumpCombo() {
    el.combo.classList.remove('bump');
    void el.combo.offsetWidth;
    el.combo.classList.add('bump');
  }

  /* ---------- lanes ---------- */
  function renderLanes() {
    el.lanes.innerHTML = G.round.lanes
      .map(
        (l, i) => `<button type="button" class="lane" data-lane="${i}" aria-label="Lane ${i + 1}: ${l.cidr}">
          <span class="key">${i + 1}</span>
          <span class="cidr">${l.cidr.split('/')[0]}<wbr><span class="pfx">/${l.prefix}</span></span>
          <span class="size">/${l.prefix} · ${fmt(l.size)} addresses</span>
        </button>`
      )
      .join('');
  }
  const laneEl = (i) => el.lanes.children[i];
  function lockLanes(on) {
    el.lanes.classList.toggle('locked', on);
  }
  function clearLaneMarks() {
    Array.from(el.lanes.children).forEach((b) => b.classList.remove('right', 'wrong', 'reveal'));
  }

  el.lanes.addEventListener('click', (e) => {
    const b = e.target.closest('[data-lane]');
    if (b) choose(Number(b.dataset.lane));
  });

  /* ---------- flow ---------- */
  function startGame(practice) {
    Object.assign(G, {
      practice,
      level: 1,
      score: 0,
      combo: 0,
      maxCombo: 0,
      lives: 3,
      routed: 0,
      attempts: 0,
    });
    el.app.classList.toggle('practice-mode', practice);
    el.menu.hidden = true;
    el.over.hidden = true;
    el.explain.hidden = true;
    el.quit.hidden = false;
    startLevel(1);
  }

  function startLevel(n) {
    G.level = n;
    G.round = L.makeRound(n);
    G.inLevel = 0;
    G.queue = [L.makePacket(G.round.lanes), L.makePacket(G.round.lanes), L.makePacket(G.round.lanes)];
    renderLanes();
    renderHud();
    renderProgress();
    lockLanes(true);
    el.packet.style.visibility = 'hidden';
    G.mode = 'banner';
    el.banner.innerHTML = `<div><p class="b-level">Level ${n}</p><p class="b-name">${G.round.name}</p><p class="b-tip">${G.round.tip}</p></div>`;
    el.banner.hidden = false;
    setTimeout(() => {
      if (G.mode !== 'banner') return;
      el.banner.hidden = true;
      nextPacket();
    }, reduced ? 1200 : 2000);
  }

  function nextPacket() {
    G.packet = G.queue.shift();
    G.queue.push(L.makePacket(G.round.lanes));
    G.elapsed = 0;
    G.duration = L.packetTime(G.level, G.combo);
    el.packetIp.textContent = G.packet.ipStr;
    el.packet.setAttribute('aria-label', `Packet for ${G.packet.ipStr}`);
    el.packet.className = 'packet enter';
    el.packet.style.opacity = '';
    el.packet.style.visibility = '';
    el.queue.innerHTML = G.queue.slice(0, 2).map((p) => `<span>${p.ipStr}</span>`).join('');
    clearLaneMarks();
    lockLanes(false);
    placePacket(G.practice ? 0.5 : 0);
    G.mode = 'playing';
  }

  function placePacket(p) {
    const trackW = el.track.clientWidth;
    const packW = el.packet.offsetWidth;
    const startX = el.queue.offsetParent && window.innerWidth > 640 ? el.queue.offsetWidth + 22 : 8;
    const endX = trackW - 34 - packW - 8;
    const x = startX + Math.max(0, endX - startX) * p;
    el.packet.style.transform = `translateX(${x}px)`;
    const left = 1 - p;
    el.timerFill.style.transform = `scaleX(${left})`;
    el.timer.classList.toggle('warn', left < 0.5 && left >= 0.25);
    el.timer.classList.toggle('crit', left < 0.25);
    el.packet.classList.toggle('danger', !G.practice && p > 0.75);
  }

  function choose(i) {
    if (G.mode !== 'playing' || i < 0 || i >= G.round.lanes.length) return;
    G.attempts++;
    if (i === G.packet.answer) correct(i);
    else miss(i);
  }

  function correct(i) {
    G.mode = 'resolving';
    lockLanes(true);
    G.combo++;
    G.maxCombo = Math.max(G.maxCombo, G.combo);
    G.routed++;
    G.inLevel++;
    const timeLeft = G.practice ? 0 : 1 - G.elapsed / G.duration;
    const pts = L.points(G.level, G.combo, timeLeft);
    G.score += pts;
    renderHud();
    renderProgress();
    bumpCombo();
    Sound.good(G.combo);
    buzz(8);
    laneEl(i).classList.add('right');
    flash('good');
    floatText(`+${pts}`);
    flyTo(laneEl(i));
    setTimeout(() => {
      if (G.mode !== 'resolving') return;
      if (G.inLevel >= L.PER_LEVEL) {
        Sound.level();
        startLevel(G.level + 1);
      } else {
        nextPacket();
      }
    }, reduced ? 150 : 320);
  }

  function miss(i) {
    G.mode = 'resolving';
    lockLanes(true);
    G.combo = 0;
    if (!G.practice) G.lives--;
    renderHud();
    Sound.bad();
    buzz([40, 30, 40]);
    flash('bad');
    if (!reduced) {
      el.arena.classList.remove('shake');
      void el.arena.offsetWidth;
      el.arena.classList.add('shake');
    }
    if (i !== null) laneEl(i).classList.add('wrong');
    laneEl(G.packet.answer).classList.add('reveal');
    setTimeout(() => showExplain(i), reduced ? 200 : 650);
  }

  function showExplain(i) {
    if (G.mode !== 'resolving') return; // the player quit in the meantime
    const lane = G.round.lanes[G.packet.answer];
    const e = L.explain(G.packet.ip, lane);
    $('#ex-title').textContent = i === null ? 'Too slow!' : 'Wrong lane';
    $('#ex-answer').innerHTML =
      `<code>${e.ip}</code> belongs to <code>${e.cidr}</code>` +
      (i !== null ? `. You sent it to <code class="bad">${G.round.lanes[i].cidr}</code>.` : '.');

    const bitsBox = $('#ex-bits');
    if (lane.prefix % 8 === 0) {
      const whole = lane.prefix / 8;
      bitsBox.innerHTML = `<div class="plain-note">A /${lane.prefix} keeps the first <b>${whole}</b> octet${whole > 1 ? 's' : ''} whole, so only those have to match: <span class="res">${e.cidr.split('/')[0].split('.').slice(0, whole).join('.')}</span>.</div>`;
    } else {
      const colour = (bits) =>
        bits
          .split('')
          .map((b, k) => `<span class="${k < e.networkBits ? 'n' : 'h'}">${b}</span>`)
          .join('');
      bitsBox.innerHTML = `
        <div class="row"><span class="lbl">IP</span><span>${colour(e.ipBin)}</span><span>= ${e.ipOct} <span class="lbl">(${e.octetName} octet)</span></span></div>
        <div class="row"><span class="lbl">Mask</span><span>${e.maskBin}</span><span>= ${e.maskOct} <span class="lbl">(/${lane.prefix})</span></span></div>
        <div class="rule"></div>
        <div class="row"><span class="lbl">AND</span><span class="res">${e.netBin}</span><span class="res">= ${e.netOct} → network ${e.cidr}</span></div>`;
    }
    $('#ex-note').innerHTML = `${e.cidr} covers <b>${e.range}</b>. ${G.round.tip}`;
    G.mode = 'explain';
    el.explain.hidden = false;
    $('#ex-continue').focus({ preventScroll: true });
  }

  function afterExplain() {
    if (G.mode !== 'explain') return;
    el.explain.hidden = true;
    if (!G.practice && G.lives <= 0) gameOver();
    else nextPacket();
  }
  $('#ex-continue').addEventListener('click', afterExplain);

  function gameOver() {
    G.mode = 'over';
    el.quit.hidden = true;
    el.explain.hidden = true;
    el.banner.hidden = true;
    const isBest = G.score > G.best;
    if (isBest) {
      G.best = G.score;
      store.set('pr-best', String(G.best));
    }
    $('#over-score').textContent = fmt(G.score);
    $('#new-best').hidden = !isBest || G.score === 0;
    const acc = G.attempts ? Math.round((G.routed / G.attempts) * 100) : 0;
    $('#over-stats').innerHTML = [
      ['Level', G.level],
      ['Routed', G.routed],
      ['Accuracy', `${acc}%`],
      ['Best combo', G.maxCombo],
    ]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)
      .join('');
    el.over.hidden = false;
    $('#again').focus({ preventScroll: true });
    renderBestMenu();
  }

  function toMenu() {
    G.mode = 'menu';
    el.banner.hidden = true;
    el.explain.hidden = true;
    el.over.hidden = true;
    el.quit.hidden = true;
    el.menu.hidden = false;
    renderBestMenu();
    $('#start').focus({ preventScroll: true });
  }

  function renderBestMenu() {
    $('#best-menu').textContent = G.best ? `Your best: ${fmt(G.best)}` : '';
  }

  /* ---------- effects ---------- */
  function flash(kind) {
    el.arena.classList.remove('flash-good', 'flash-bad');
    void el.arena.offsetWidth;
    el.arena.classList.add(`flash-${kind}`);
  }

  function floatText(text) {
    const a = el.arena.getBoundingClientRect();
    const p = el.packet.getBoundingClientRect();
    const f = document.createElement('span');
    f.className = 'float';
    f.textContent = text;
    f.style.left = `${p.left - a.left + p.width / 2 - 20}px`;
    f.style.top = `${p.top - a.top - 10}px`;
    el.floats.appendChild(f);
    setTimeout(() => f.remove(), 950);
  }

  /** Send the packet down towards the lane it was routed to. */
  function flyTo(lane) {
    const p = el.packet.getBoundingClientRect();
    const l = lane.getBoundingClientRect();
    const a = el.arena.getBoundingClientRect();
    const current = new DOMMatrixReadOnly(getComputedStyle(el.packet).transform).m41;
    const dx = l.left + l.width / 2 - (p.left + p.width / 2);
    const dy = a.bottom - p.top;
    el.packet.classList.add('fly');
    el.packet.style.transform = `translate(${current + dx}px, ${dy}px) scale(0.5)`;
  }

  /* ---------- the loop ---------- */
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(50, now - last); // a hidden tab pauses the game instead of jumping
    last = now;
    if (G.mode === 'playing' && !G.practice) {
      G.elapsed += dt;
      const p = Math.min(1, G.elapsed / G.duration);
      placePacket(p);
      if (p >= 1) miss(null);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  window.addEventListener('resize', () => {
    if (G.mode === 'playing') placePacket(G.practice ? 0.5 : Math.min(1, G.elapsed / G.duration));
  });

  /* ---------- input ---------- */
  $('#start').addEventListener('click', () => startGame(false));
  $('#practice').addEventListener('click', () => startGame(true));
  $('#again').addEventListener('click', () => startGame(G.practice));
  $('#to-menu').addEventListener('click', toMenu);
  el.quit.addEventListener('click', () => {
    if (!G.practice && G.score > 0 && G.mode !== 'over') gameOver();
    else toMenu();
  });
  $('#share').addEventListener('click', async () => {
    const text = `I routed ${G.routed} packets and scored ${fmt(G.score)} in Packet Runner (level ${G.level}). Can you beat it? ${location.origin}`;
    try {
      await navigator.clipboard.writeText(text);
      toast('Score copied, paste it anywhere');
    } catch {
      toast('Copy not available here');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[1-4]$/.test(e.key)) {
      choose(Number(e.key) - 1);
      return;
    }
    if (e.key === 'Escape' && G.mode !== 'menu') {
      toMenu();
      return;
    }
    if (e.key === 'Enter' || e.key === ' ') {
      if (G.mode === 'explain') {
        e.preventDefault();
        afterExplain();
      }
    }
  });

  let toastTimer;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 1800);
  }

  // A sample board behind the menu so the screen isn't empty.
  G.round = L.makeRound(1);
  renderLanes();
  lockLanes(true);
  renderHud();
  renderProgress();
  el.packetIp.textContent = L.makePacket(G.round.lanes).ipStr;
  placePacket(0.35);
  renderBestMenu();
})();
