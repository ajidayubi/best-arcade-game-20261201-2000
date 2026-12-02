// Lumen Harvest — an original arcade game.
// You are the Lantern Keeper. Catch the falling light-orbs in your lantern's
// glow, dodge the burning embers, and keep the night lit wave after wave.
// Score at the top, lives in the top-left corner, wave in the top-right.
// Written fresh for make.fun's "Make the best arcade game" bounty.

(function () {
  'use strict';

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var W = 960;
  var H = 640;
  var GROUND_Y = 592;

  // ---------- tiny seeded RNG (deterministic screenshots) ----------
  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- game state ----------
  var state = 'title'; // title | playing | paused | over
  var score = 0;
  var best = 0;
  try { best = parseInt(localStorage.getItem('lumenHarvestBest') || '0', 10) || 0; } catch (e) { best = 0; }
  var lives = 3;
  var wave = 1;
  var combo = 1;
  var maxCombo = 1;
  var caughtThisWave = 0;
  var orbsToClearWave = 12;
  var bannerTimer = 0;      // seconds left showing the wave-clear banner
  var bannerText = '';
  var waveBonus = 0;
  var slowTimer = 0;        // seconds of slow-fall left
  var invulnTimer = 0;      // seconds of post-hit invulnerability
  var shakeTimer = 0;
  var time = 0;
  var spawnTimer = 0;
  var entities = [];        // falling things: {kind, x, y, vy, r, rot, spin, seed}
  var particles = [];       // sparkles: {x, y, vx, vy, life, maxLife, color, size}
  var floatingTexts = [];   // score popups: {x, y, text, life, color}

  var player = { x: W / 2, y: GROUND_Y - 34, w: 110, speed: 460, targetX: W / 2, usingMouse: false };

  // ---------- audio (WebAudio, no assets) ----------
  var audioCtx = null;
  var muted = false;
  function ensureAudio() {
    if (!audioCtx) {
      try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { audioCtx = null; }
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  }
  function beep(freq, dur, type, vol, slideTo) {
    if (muted || !audioCtx) return;
    try {
      var o = audioCtx.createOscillator();
      var g = audioCtx.createGain();
      o.type = type || 'sine';
      o.frequency.setValueAtTime(freq, audioCtx.currentTime);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, audioCtx.currentTime + dur);
      g.gain.setValueAtTime(vol || 0.12, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + dur);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + dur);
    } catch (e) { /* audio is best-effort */ }
  }
  function sfx(name) {
    if (name === 'catch') beep(660 + combo * 40, 0.12, 'sine', 0.14, 990 + combo * 40);
    else if (name === 'firefly') { beep(880, 0.1, 'triangle', 0.14); setTimeout(function () { beep(1320, 0.14, 'triangle', 0.12); }, 70); }
    else if (name === 'slow') { beep(520, 0.25, 'sine', 0.1, 780); }
    else if (name === 'hit') beep(180, 0.3, 'sawtooth', 0.16, 60);
    else if (name === 'wave') { beep(523, 0.12, 'triangle', 0.13); setTimeout(function () { beep(659, 0.12, 'triangle', 0.13); }, 110); setTimeout(function () { beep(784, 0.2, 'triangle', 0.14); }, 220); }
    else if (name === 'over') { beep(392, 0.25, 'triangle', 0.13, 330); setTimeout(function () { beep(330, 0.25, 'triangle', 0.13, 262); }, 220); setTimeout(function () { beep(196, 0.5, 'triangle', 0.14, 131); }, 440); }
  }

  // ---------- background stars (fixed, seeded) ----------
  var stars = [];
  (function () {
    var rng = mulberry32(20261201);
    for (var i = 0; i < 110; i++) {
      stars.push({ x: rng() * W, y: rng() * 420, r: 0.6 + rng() * 1.6, tw: rng() * Math.PI * 2, sp: 0.5 + rng() * 1.5 });
    }
  })();

  // ---------- input ----------
  var keys = {};
  window.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === ' ') e.preventDefault();
    keys[e.key.toLowerCase()] = true;
    ensureAudio();
    if (e.key === 'm' || e.key === 'M') muted = !muted;
    if (state === 'title' && (e.key === 'Enter' || e.key === ' ')) startGame();
    else if (state === 'over' && (e.key === 'r' || e.key === 'R' || e.key === 'Enter' || e.key === ' ')) startGame();
    else if (state === 'playing' && (e.key === 'p' || e.key === 'P' || e.key === 'Escape')) state = 'paused';
    else if (state === 'paused' && (e.key === 'p' || e.key === 'P' || e.key === 'Escape' || e.key === 'Enter')) state = 'playing';
  });
  window.addEventListener('keyup', function (e) { keys[e.key.toLowerCase()] = false; });
  canvas.addEventListener('mousemove', function (e) {
    var rect = canvas.getBoundingClientRect();
    var x = (e.clientX - rect.left) * (W / rect.width);
    player.targetX = x;
    player.usingMouse = true;
  });
  canvas.addEventListener('mousedown', function () {
    ensureAudio();
    if (state === 'title' || state === 'over') startGame();
    else if (state === 'paused') state = 'playing';
  });

  function startGame() {
    score = 0; lives = 3; wave = 1; combo = 1; maxCombo = 1;
    caughtThisWave = 0; orbsToClearWave = 12;
    bannerTimer = 0; slowTimer = 0; invulnTimer = 0; shakeTimer = 0;
    entities = []; particles = []; floatingTexts = [];
    player.x = W / 2; player.targetX = W / 2;
    state = 'playing';
  }

  function gameOver() {
    state = 'over';
    if (score > best) {
      best = score;
      try { localStorage.setItem('lumenHarvestBest', String(best)); } catch (e) { /* ignore */ }
    }
    sfx('over');
  }

  // ---------- spawning ----------
  function spawnInterval() {
    return Math.max(0.34, 0.95 - wave * 0.07);
  }
  function fallSpeed() {
    var base = 135 + wave * 16;
    if (slowTimer > 0) base *= 0.55;
    return base;
  }
  function spawnEntity() {
    var roll = Math.random();
    var kind = 'orb';
    if (roll < 0.62) kind = 'orb';
    else if (roll < 0.84) kind = 'ember';
    else if (roll < 0.93) kind = 'firefly';
    else kind = 'slow';
    var speed = fallSpeed() * (0.85 + Math.random() * 0.4);
    if (kind === 'ember') speed *= 1.15;
    entities.push({
      kind: kind,
      x: 40 + Math.random() * (W - 80),
      y: -24,
      vy: speed,
      r: kind === 'orb' ? 13 : kind === 'ember' ? 14 : 11,
      rot: Math.random() * Math.PI * 2,
      spin: (Math.random() - 0.5) * 3
    });
  }

  function burst(x, y, color, n) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var sp = 40 + Math.random() * 160;
      particles.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: 0.6, maxLife: 0.6, color: color, size: 2 + Math.random() * 3 });
    }
  }
  function addText(x, y, text, color) {
    floatingTexts.push({ x: x, y: y, text: text, life: 1.0, color: color });
  }

  // ---------- update ----------
  function update(dt) {
    time += dt;
    if (bannerTimer > 0) bannerTimer -= dt;
    if (slowTimer > 0) slowTimer -= dt;
    if (invulnTimer > 0) invulnTimer -= dt;
    if (shakeTimer > 0) shakeTimer -= dt;

    // player movement
    var dir = 0;
    if (keys['arrowleft'] || keys['a']) dir -= 1;
    if (keys['arrowright'] || keys['d']) dir += 1;
    if (dir !== 0) {
      player.usingMouse = false;
      player.x += dir * player.speed * dt;
    } else if (player.usingMouse) {
      var dx = player.targetX - player.x;
      player.x += dx * Math.min(1, dt * 14);
    }
    player.x = Math.max(55, Math.min(W - 55, player.x));

    // spawn
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnEntity();
      spawnTimer = spawnInterval();
    }

    // entities fall + collide
    var catchY = player.y - 6;
    for (var i = entities.length - 1; i >= 0; i--) {
      var e = entities[i];
      e.y += e.vy * dt;
      e.rot += e.spin * dt;
      var caught = false;
      if (e.y >= catchY - 14 && e.y <= catchY + 30 && Math.abs(e.x - player.x) < player.w / 2 + e.r * 0.4) {
        caught = true;
      }
      if (caught) {
        if (e.kind === 'orb') {
          var pts = 10 * combo;
          score += pts;
          addText(e.x, e.y - 18, '+' + pts, '#ffd76a');
          burst(e.x, e.y, '#ffd76a', 12);
          sfx('catch');
          combo = Math.min(8, combo + 1);
          if (combo > maxCombo) maxCombo = combo;
          caughtThisWave++;
          if (caughtThisWave >= orbsToClearWave) {
            waveBonus = 100 * wave;
            score += waveBonus;
            bannerText = 'WAVE ' + wave + ' CLEAR!  +' + waveBonus;
            bannerTimer = 2.2;
            sfx('wave');
            wave++;
            caughtThisWave = 0;
            orbsToClearWave = 10 + wave * 2;
          }
        } else if (e.kind === 'firefly') {
          score += 50;
          addText(e.x, e.y - 18, '+50', '#7dff9a');
          burst(e.x, e.y, '#7dff9a', 14);
          sfx('firefly');
        } else if (e.kind === 'slow') {
          slowTimer = 6;
          addText(e.x, e.y - 18, 'SLOW', '#8ecbff');
          burst(e.x, e.y, '#8ecbff', 10);
          sfx('slow');
        } else if (e.kind === 'ember') {
          if (invulnTimer <= 0) {
            lives--;
            combo = 1;
            shakeTimer = 0.35;
            burst(e.x, e.y, '#ff5a4e', 18);
            addText(player.x, player.y - 60, '-1 LIFE', '#ff5a4e');
            sfx('hit');
            invulnTimer = 1.5;
            if (lives <= 0) { entities.splice(i, 1); gameOver(); return; }
          }
        }
        entities.splice(i, 1);
      } else if (e.y > GROUND_Y + 10) {
        // hit the ground: orbs break the combo
        if (e.kind === 'orb') { combo = 1; }
        if (e.kind === 'ember') burst(e.x, GROUND_Y, '#ff8a5c', 6);
        entities.splice(i, 1);
      }
    }

    // particles + floating texts
    for (var p = particles.length - 1; p >= 0; p--) {
      var pt = particles[p];
      pt.life -= dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 220 * dt;
      if (pt.life <= 0) particles.splice(p, 1);
    }
    for (var t = floatingTexts.length - 1; t >= 0; t--) {
      var ft = floatingTexts[t];
      ft.life -= dt;
      ft.y -= 42 * dt;
      if (ft.life <= 0) floatingTexts.splice(t, 1);
    }
  }

  // ---------- drawing ----------
  function drawBackground() {
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0a1030');
    g.addColorStop(0.55, '#141b45');
    g.addColorStop(1, '#2a2350');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);

    // stars
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var a = 0.35 + 0.45 * Math.abs(Math.sin(time * s.sp + s.tw));
      ctx.globalAlpha = a;
      ctx.fillStyle = '#dfe8ff';
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // moon
    var mg = ctx.createRadialGradient(830, 92, 8, 830, 92, 70);
    mg.addColorStop(0, 'rgba(255,244,200,0.95)');
    mg.addColorStop(0.35, 'rgba(255,240,190,0.55)');
    mg.addColorStop(1, 'rgba(255,240,190,0)');
    ctx.fillStyle = mg;
    ctx.beginPath(); ctx.arc(830, 92, 70, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(830, 92, 34, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f0df9e';
    ctx.beginPath(); ctx.arc(820, 84, 7, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(842, 102, 5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(838, 80, 4, 0, Math.PI * 2); ctx.fill();

    // hills
    ctx.fillStyle = '#1b1440';
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y);
    ctx.quadraticCurveTo(180, 520, 380, GROUND_Y - 18);
    ctx.quadraticCurveTo(600, 500, 800, GROUND_Y - 6);
    ctx.quadraticCurveTo(900, 540, W, GROUND_Y - 20);
    ctx.lineTo(W, H); ctx.lineTo(0, H);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#241a4d';
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y + 8);
    ctx.quadraticCurveTo(240, 560, 520, GROUND_Y + 2);
    ctx.quadraticCurveTo(760, 566, W, GROUND_Y + 10);
    ctx.lineTo(W, H); ctx.lineTo(0, H);
    ctx.closePath(); ctx.fill();

    // ground
    ctx.fillStyle = '#120e2e';
    ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
    ctx.fillStyle = '#2c2358';
    ctx.fillRect(0, GROUND_Y, W, 3);
  }

  function drawPlayer() {
    var blink = invulnTimer > 0 && Math.floor(time * 12) % 2 === 0;
    if (blink) ctx.globalAlpha = 0.35;

    // lantern glow
    var glow = ctx.createRadialGradient(player.x, player.y - 10, 6, player.x, player.y - 10, 130);
    glow.addColorStop(0, 'rgba(255,214,106,0.5)');
    glow.addColorStop(1, 'rgba(255,214,106,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(player.x, player.y - 10, 130, 0, Math.PI * 2); ctx.fill();

    // catch basket glow line
    ctx.strokeStyle = 'rgba(255,214,106,0.85)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(player.x - player.w / 2, player.y - 8);
    ctx.lineTo(player.x + player.w / 2, player.y - 8);
    ctx.stroke();

    // cloak
    ctx.fillStyle = '#3b2d7a';
    ctx.beginPath();
    ctx.moveTo(player.x, player.y - 58);
    ctx.quadraticCurveTo(player.x - 34, player.y - 30, player.x - 26, player.y + 18);
    ctx.lineTo(player.x + 26, player.y + 18);
    ctx.quadraticCurveTo(player.x + 34, player.y - 30, player.x, player.y - 58);
    ctx.closePath(); ctx.fill();
    // hood
    ctx.fillStyle = '#4a3794';
    ctx.beginPath(); ctx.arc(player.x, player.y - 52, 17, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#241a4d';
    ctx.beginPath(); ctx.arc(player.x, player.y - 50, 11, 0, Math.PI * 2); ctx.fill();
    // face glow
    ctx.fillStyle = '#ffd76a';
    ctx.beginPath(); ctx.arc(player.x, player.y - 50, 5, 0, Math.PI * 2); ctx.fill();
    // lantern in hand
    var swing = Math.sin(time * 3) * 4;
    ctx.strokeStyle = '#8a6d2f';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(player.x + 20, player.y - 28); ctx.lineTo(player.x + 30 + swing, player.y - 12); ctx.stroke();
    ctx.fillStyle = '#ffcf4d';
    ctx.beginPath(); ctx.arc(player.x + 30 + swing, player.y - 6, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(player.x + 30 + swing, player.y - 6, 4, 0, Math.PI * 2); ctx.fill();

    ctx.globalAlpha = 1;
  }

  function drawEntity(e) {
    ctx.save();
    ctx.translate(e.x, e.y);
    if (e.kind === 'orb') {
      var og = ctx.createRadialGradient(0, 0, 2, 0, 0, 26);
      og.addColorStop(0, 'rgba(255,215,106,0.9)');
      og.addColorStop(1, 'rgba(255,215,106,0)');
      ctx.fillStyle = og;
      ctx.beginPath(); ctx.arc(0, 0, 26, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffd76a';
      ctx.beginPath(); ctx.arc(0, 0, e.r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff3c4';
      ctx.beginPath(); ctx.arc(-3, -4, 5, 0, Math.PI * 2); ctx.fill();
    } else if (e.kind === 'ember') {
      ctx.rotate(e.rot);
      var eg = ctx.createRadialGradient(0, 0, 2, 0, 0, 28);
      eg.addColorStop(0, 'rgba(255,90,78,0.85)');
      eg.addColorStop(1, 'rgba(255,90,78,0)');
      ctx.fillStyle = eg;
      ctx.beginPath(); ctx.arc(0, 0, 28, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ff5a4e';
      ctx.beginPath();
      ctx.moveTo(0, -e.r - 4);
      ctx.lineTo(e.r, 0); ctx.lineTo(0, e.r + 4); ctx.lineTo(-e.r, 0);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffb03a';
      ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
    } else if (e.kind === 'firefly') {
      var fg = ctx.createRadialGradient(0, 0, 2, 0, 0, 24);
      fg.addColorStop(0, 'rgba(125,255,154,0.9)');
      fg.addColorStop(1, 'rgba(125,255,154,0)');
      ctx.fillStyle = fg;
      ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#7dff9a';
      ctx.beginPath(); ctx.arc(0, 0, e.r - 2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(125,255,154,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, e.r + 3, 0, Math.PI * 2); ctx.stroke();
    } else if (e.kind === 'slow') {
      var sg = ctx.createRadialGradient(0, 0, 2, 0, 0, 24);
      sg.addColorStop(0, 'rgba(142,203,255,0.9)');
      sg.addColorStop(1, 'rgba(142,203,255,0)');
      ctx.fillStyle = sg;
      ctx.beginPath(); ctx.arc(0, 0, 24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#8ecbff';
      ctx.beginPath(); ctx.arc(0, 0, e.r - 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#0a1030';
      ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('S', 0, 1);
    }
    ctx.restore();
  }

  function drawHUD() {
    // score, top center
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
    ctx.fillText('SCORE', W / 2, 14);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px "Trebuchet MS", sans-serif';
    ctx.fillText(String(score), W / 2, 30);
    // combo
    if (combo > 1) {
      ctx.fillStyle = '#ffd76a';
      ctx.font = 'bold 16px "Trebuchet MS", sans-serif';
      ctx.fillText('COMBO x' + combo, W / 2, 70);
    }
    // lives, top-left corner
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
    ctx.fillText('LIVES', 20, 14);
    for (var i = 0; i < 3; i++) {
      var lx = 32 + i * 30;
      var ly = 44;
      ctx.fillStyle = i < lives ? '#ffcf4d' : 'rgba(255,255,255,0.18)';
      ctx.beginPath(); ctx.arc(lx, ly, 10, 0, Math.PI * 2); ctx.fill();
      if (i < lives) {
        ctx.fillStyle = '#fff3c4';
        ctx.beginPath(); ctx.arc(lx - 2, ly - 2, 4, 0, Math.PI * 2); ctx.fill();
      }
    }
    // wave, top-right corner
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = 'bold 13px "Trebuchet MS", sans-serif';
    ctx.fillText('WAVE', W - 20, 14);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px "Trebuchet MS", sans-serif';
    ctx.fillText(String(wave), W - 20, 30);
    // slow timer
    if (slowTimer > 0) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#8ecbff';
      ctx.font = 'bold 15px "Trebuchet MS", sans-serif';
      ctx.fillText('SLOW ' + Math.ceil(slowTimer) + 's', W - 20, 72);
    }
    // wave progress, bottom-left
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = 'bold 12px "Trebuchet MS", sans-serif';
    ctx.fillText('WAVE ' + wave + '  ' + caughtThisWave + ' / ' + orbsToClearWave + ' ORBS', 20, H - 24);
    ctx.fillStyle = 'rgba(255,255,255,0.2)';
    ctx.fillRect(20, H - 14, 160, 5);
    ctx.fillStyle = '#ffd76a';
    ctx.fillRect(20, H - 14, 160 * Math.min(1, caughtThisWave / orbsToClearWave), 5);
  }

  function drawParticles() {
    for (var i = 0; i < particles.length; i++) {
      var p = particles[i];
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    for (var t = 0; t < floatingTexts.length; t++) {
      var ft = floatingTexts[t];
      ctx.globalAlpha = Math.max(0, ft.life);
      ctx.fillStyle = ft.color;
      ctx.font = 'bold 18px "Trebuchet MS", sans-serif';
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.globalAlpha = 1;
  }

  function panel(x, y, w, h) {
    ctx.fillStyle = 'rgba(8, 12, 34, 0.82)';
    ctx.strokeStyle = 'rgba(255, 215, 106, 0.5)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 14);
    ctx.fill(); ctx.stroke();
  }

  function drawTitle() {
    ctx.fillStyle = 'rgba(7, 11, 29, 0.45)';
    ctx.fillRect(0, 0, W, H);
    panel(W / 2 - 330, 108, 660, 400);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd76a';
    ctx.font = 'bold 58px "Trebuchet MS", sans-serif';
    ctx.fillText('LUMEN HARVEST', W / 2, 140);
    ctx.fillStyle = '#cfe0ff';
    ctx.font = '20px "Trebuchet MS", sans-serif';
    ctx.fillText('Catch the falling light. Dodge the burning embers.', W / 2, 208);
    ctx.fillStyle = '#ffffff';
    ctx.font = '17px "Trebuchet MS", sans-serif';
    ctx.fillText('Move:  ← →  or  A / D  or  mouse', W / 2, 258);
    ctx.fillText('Gold orb +10 × combo   •   Green firefly +50', W / 2, 288);
    ctx.fillText('Red ember costs a life   •   Blue orb slows the fall', W / 2, 318);
    ctx.fillText('P pause   •   M mute', W / 2, 348);
    ctx.fillStyle = '#ffd76a';
    ctx.font = 'bold 24px "Trebuchet MS", sans-serif';
    ctx.fillText('Press ENTER or click to play', W / 2, 408);
    if (best > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.font = '16px "Trebuchet MS", sans-serif';
      ctx.fillText('Best score: ' + best, W / 2, 452);
    }
  }

  function drawPaused() {
    ctx.fillStyle = 'rgba(7, 11, 29, 0.55)';
    ctx.fillRect(0, 0, W, H);
    panel(W / 2 - 200, H / 2 - 80, 400, 160);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 40px "Trebuchet MS", sans-serif';
    ctx.fillText('PAUSED', W / 2, H / 2 - 48);
    ctx.fillStyle = '#cfe0ff';
    ctx.font = '17px "Trebuchet MS", sans-serif';
    ctx.fillText('Press P or click to keep playing', W / 2, H / 2 + 12);
  }

  function drawGameOver() {
    ctx.fillStyle = 'rgba(7, 11, 29, 0.55)';
    ctx.fillRect(0, 0, W, H);
    panel(W / 2 - 280, 130, 560, 360);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff8a7a';
    ctx.font = 'bold 46px "Trebuchet MS", sans-serif';
    ctx.fillText('GAME OVER', W / 2, 164);
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    ctx.font = 'bold 14px "Trebuchet MS", sans-serif';
    ctx.fillText('FINAL SCORE', W / 2, 232);
    ctx.fillStyle = '#ffd76a';
    ctx.font = 'bold 64px "Trebuchet MS", sans-serif';
    ctx.fillText(String(score), W / 2, 254);
    ctx.fillStyle = '#ffffff';
    ctx.font = '19px "Trebuchet MS", sans-serif';
    ctx.fillText('Wave reached: ' + wave + '    •    Best combo: x' + maxCombo, W / 2, 336);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.font = '16px "Trebuchet MS", sans-serif';
    ctx.fillText('Best score: ' + best, W / 2, 368);
    ctx.fillStyle = '#ffd76a';
    ctx.font = 'bold 22px "Trebuchet MS", sans-serif';
    ctx.fillText('Press R to play again', W / 2, 424);
  }

  function drawBanner() {
    if (bannerTimer <= 0) return;
    var a = Math.min(1, bannerTimer / 0.4);
    ctx.globalAlpha = a;
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffd76a';
    ctx.font = 'bold 44px "Trebuchet MS", sans-serif';
    ctx.fillText(bannerText, W / 2, 250);
    ctx.globalAlpha = 1;
  }

  function render() {
    ctx.save();
    if (shakeTimer > 0) {
      var s = 6 * (shakeTimer / 0.35);
      ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
    }
    drawBackground();
    if (state === 'title') {
      // a few decorative orbs drifting on the title screen
      for (var i = 0; i < entities.length; i++) drawEntity(entities[i]);
      drawPlayer();
      drawHUD();
      drawTitle();
    } else {
      for (var j = 0; j < entities.length; j++) drawEntity(entities[j]);
      drawPlayer();
      drawParticles();
      drawHUD();
      drawBanner();
      if (state === 'paused') drawPaused();
      if (state === 'over') drawGameOver();
    }
    ctx.restore();
  }

  // ---------- deterministic screenshot states (?shot=start|play|end) ----------
  function applyShotMode() {
    var params = new URLSearchParams(window.location.search);
    var shot = params.get('shot');
    if (!shot) return false;
    var seed = parseInt(params.get('seed') || '7', 10) || 7;
    var rng = mulberry32(seed);
    if (shot === 'start') {
      state = 'title';
      score = 0; lives = 3; wave = 1; combo = 1;
      entities = [];
      for (var i = 0; i < 6; i++) {
        entities.push({ kind: i % 3 === 2 ? 'ember' : 'orb', x: 120 + rng() * 720, y: 90 + rng() * 300, vy: 0, r: 13, rot: rng() * 6, spin: 0 });
      }
    } else if (shot === 'play') {
      state = 'playing';
      score = 340; lives = 3; wave = 2; combo = 3; maxCombo = 4;
      caughtThisWave = 7; orbsToClearWave = 14;
      player.x = 430; player.targetX = 430;
      entities = [];
      var kinds = ['orb', 'orb', 'ember', 'orb', 'firefly', 'orb', 'slow', 'orb'];
      for (var j = 0; j < kinds.length; j++) {
        entities.push({ kind: kinds[j], x: 110 + rng() * 740, y: 70 + j * 62 + rng() * 20, vy: 0, r: 13, rot: rng() * 6, spin: 0 });
      }
      particles = [];
      burst(430, 470, '#ffd76a', 10);
      addText(470, 440, '+30', '#ffd76a');
    } else if (shot === 'end') {
      state = 'over';
      score = 1280; lives = 0; wave = 5; maxCombo = 6; best = Math.max(best, 1280);
      caughtThisWave = 9; orbsToClearWave = 18;
      entities = [];
      player.x = 300;
    }
    time = 1.2;
    render();
    return true;
  }

  // ---------- main loop ----------
  var last = 0;
  function loop(ts) {
    var dt = Math.min(0.05, (ts - last) / 1000 || 0.016);
    last = ts;
    if (state === 'playing') update(dt);
    else time += dt;
    render();
    requestAnimationFrame(loop);
  }

  if (!applyShotMode()) {
    requestAnimationFrame(loop);
  }
})();
