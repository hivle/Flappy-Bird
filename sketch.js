console.log('[flappy] build 2026-12-06 v9.1');

// Gameplay values follow the original game's mechanics. Units are pixels at
// the 2x art scale on a 288x512 playfield, and simulation steps (60 per second).
const CONFIG = {
    width: 288,
    height: 512,
    groundY: 400,            // top edge of the ground strip
    groundFill: '#ded895',   // colour below the ground image (it is 100 px, the strip is 112)
    scrollSpeed: 2,          // ground and pipes, px per step
    bird: {
        x: 80,               // hitbox left edge
        startY: 246,         // hitbox top edge
        size: 20,            // square hitbox centred on the sprite; ignores rotation
        gravity: 0.3,
        flapVelocity: -5,    // a flap sets the vertical velocity, it does not add to it
        maxFallSpeed: 8,
        flapSpin: -10,       // angular velocity set by a flap, deg per step
        spinAccel: 0.4,      // deg per step^2
        minAngle: -20,
        maxAngle: 90,
        bobStep: 8,          // hover: degrees of the sine wave per step
        bobAmplitude: 4,     // hover: px
    },
    wings: {
        frames: [0, 1, 2, 1, 0, 1, 2, 1, 0, 1, 2, 1],
        restFrame: 1,        // shown once a flap's wingbeats have finished
        tick: 15,            // added to the frame timer every step
        flapFrameTime: 33,   // after a tap: 3 steps per frame, plays once (3 wingbeats)
        hoverFrameTime: 100, // while hovering: 7 steps per frame, loops
    },
    pipe: {
        width: 52,
        height: 320,
        gap: 96,
        spacing: 105,        // clear space between consecutive pipes
        minLowerTop: 180,    // lower pipe's top edge: uniform integer in [180, 360)
        maxLowerTop: 360,
        startLowerTop: 274,
    },
    timing: {
        readyInputDelay: 30,    // steps on Get Ready before a tap is accepted
        dieSoundDelay: 17,      // after a pipe crash, the falling sound plays this many steps later
        gameOverDelay: 34,      // steps from a crash to the game-over banner
        gameOverPanelDelay: 93, // ...and to the score card sliding in
        restartDelay: 123,      // steps from a crash until restart is allowed...
        restartDelayScored: 153, // ...or this many when the score is above 0
        flashSteps: 60,         // white crash flash, fades out with an ease-out curve
        fadeSteps: 30,          // black fade out before a new round, and back in after
    },
    medals: [                   // the original's thresholds; highest first
        { tier: 'platinum', min: 40 },
        { tier: 'gold', min: 30 },
        { tier: 'silver', min: 20 },
        { tier: 'bronze', min: 10 },
    ],
    topScores: 10,              // runs kept on the local leaderboard
};

const f32 = Math.fround; // the original does its physics in 32-bit floats

const memoryStore = {}; // what this session could not save (see writeStorage)
const unreadable = {};  // keys whose latest read threw (see readStorage)

const STATE = { MENU: 'menu', READY: 'ready', PLAYING: 'playing', PAUSED: 'paused', GAMEOVER: 'gameover' };

class WingAnimation {
    constructor() {
        this.play(false);
    }

    play(flapping) {
        this.loop = !flapping;
        this.frameTime = flapping ? CONFIG.wings.flapFrameTime : CONFIG.wings.hoverFrameTime;
        this.timer = 0;
        this.index = 0;
        this.done = false;
    }

    update() {
        if (this.done) return;
        this.timer += CONFIG.wings.tick;
        if (this.timer < this.frameTime) return;
        this.timer = 0;
        this.index++;
        if (this.index >= CONFIG.wings.frames.length) {
            this.index = 0;
            if (!this.loop) this.done = true;
        }
    }

    get frame() {
        return this.done ? CONFIG.wings.restFrame : CONFIG.wings.frames[this.index];
    }
}

class Bird {
    constructor(game) {
        this.game = game;
        this.wings = new WingAnimation();
        this.reset();
    }

    reset() {
        const c = CONFIG.bird;
        this.x = c.x;
        this.y = c.startY;
        this.velocity = 0;
        this.gravity = 0;
        this.angle = 0;
        this.spin = 0;
        this.spinAccel = f32(c.spinAccel);
        this.dead = false;
        this.hovering = true;
        this.bobAngle = 0;
        this.bobOffset = 0;
        this.wings.play(false);
    }

    get centerX() {
        return this.x + CONFIG.bird.size / 2;
    }

    get centerY() {
        return this.y + CONFIG.bird.size / 2;
    }

    flap() {
        const c = CONFIG.bird;
        this.hovering = false;
        if (this.y < 0 || this.dead) return; // no flapping once above the top edge
        playSound('wing');
        this.wings.play(true);
        this.velocity = f32(c.flapVelocity);
        this.gravity = f32(c.gravity);
        this.spin = f32(c.flapSpin);
        this.spinAccel = f32(c.spinAccel);
    }

    update() {
        const c = CONFIG.bird;
        this.wings.update();
        if (this.hovering) {
            this.bobAngle += c.bobStep;
            if (this.bobAngle === 360) this.bobAngle = 0;
            this.bobOffset = f32(Math.sin(this.bobAngle * Math.PI / 180) * c.bobAmplitude);
            return;
        }
        this.bobOffset = 0;
        this.velocity = f32(this.velocity + this.gravity);
        if (this.velocity > c.maxFallSpeed) this.velocity = c.maxFallSpeed;
        this.y = Math.trunc(f32(this.y + this.velocity));
        const floor = CONFIG.groundY - c.size;
        if (this.y > floor) {
            this.y = floor;
            this.gravity = 0;
            this.velocity = 0;
        }
        this.angle = f32(this.angle + this.spin);
        this.spin = f32(this.spin + this.spinAccel);
        this.angle = Math.max(c.minAngle, Math.min(c.maxAngle, this.angle));
    }

    show(ctx) {
        const f = this.game.birdFrames[this.wings.frame];
        ctx.save();
        ctx.translate(this.centerX, this.centerY + Math.trunc(this.bobOffset));
        ctx.rotate(Math.trunc(this.angle) * Math.PI / 180);
        ctx.drawImage(f.img, f.sx, f.sy, f.sw, f.sh, -f.sw / 2, -f.sh / 2, f.sw, f.sh);
        ctx.restore();
    }
}

// ---------- Sound: our own effects, synthesised with Web Audio ----------
// They play at the same moments as the original's: wing on a flap, point on
// a score, hit on a crash, a falling sound after a pipe crash, and a swoosh
// for screen changes.

const sound = {
    enabled: readStorage('flappy.sound') !== 'off',
    ctx: null,
    out: null,
    noise: null,
};

// Browsers only allow audio after a user gesture, so this runs on each one.
function ensureAudio() {
    if (!sound.enabled) return;
    try {
        if (!sound.ctx) {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            sound.ctx = new AudioCtx();
            sound.out = sound.ctx.createGain();
            sound.out.gain.value = 0.5;
            sound.out.connect(sound.ctx.destination);
            const length = sound.ctx.sampleRate; // 1 s of white noise
            sound.noise = sound.ctx.createBuffer(1, length, sound.ctx.sampleRate);
            const data = sound.noise.getChannelData(0);
            for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
        }
        if (sound.ctx.state === 'suspended') sound.ctx.resume();
    } catch (e) {
        // no audio available: play silently
    }
}

function envelope(gain, t, attack, peak, release) {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + release);
    return gain;
}

function noiseAt(ac, t, duration) {
    const src = ac.createBufferSource();
    src.buffer = sound.noise;
    src.start(t, Math.random() * 0.5, duration);
    return src;
}

function toneAt(ac, type, t, duration) {
    const osc = ac.createOscillator();
    osc.type = type;
    osc.start(t);
    osc.stop(t + duration);
    return osc;
}

const SOUNDS = {
    wing(ac, out, t) { // a short feathery "fwip"
        const filter = ac.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.value = 1.4;
        filter.frequency.setValueAtTime(2200, t);
        filter.frequency.exponentialRampToValueAtTime(500, t + 0.1);
        noiseAt(ac, t, 0.12).connect(filter).connect(envelope(ac.createGain(), t, 0.01, 0.9, 0.1)).connect(out);
    },
    point(ac, out, t) { // a bright two-note blip
        [[988, 0], [1480, 0.07]].forEach(([freq, dt]) => {
            const osc = toneAt(ac, 'square', t + dt, 0.13);
            osc.frequency.value = freq;
            osc.connect(envelope(ac.createGain(), t + dt, 0.005, 0.16, 0.11)).connect(out);
        });
    },
    hit(ac, out, t) { // a dull thud
        const filter = ac.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 900;
        noiseAt(ac, t, 0.15).connect(filter).connect(envelope(ac.createGain(), t, 0.003, 0.9, 0.13)).connect(out);
        const osc = toneAt(ac, 'sine', t, 0.18);
        osc.frequency.setValueAtTime(190, t);
        osc.frequency.exponentialRampToValueAtTime(45, t + 0.16);
        osc.connect(envelope(ac.createGain(), t, 0.003, 0.8, 0.16)).connect(out);
    },
    die(ac, out, t) { // a falling whistle
        const osc = toneAt(ac, 'triangle', t, 0.56);
        osc.frequency.setValueAtTime(620, t);
        osc.frequency.exponentialRampToValueAtTime(130, t + 0.5);
        osc.connect(envelope(ac.createGain(), t, 0.02, 0.35, 0.5)).connect(out);
    },
    swoosh(ac, out, t) { // a soft rising whoosh
        const filter = ac.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.value = 0.9;
        filter.frequency.setValueAtTime(350, t);
        filter.frequency.exponentialRampToValueAtTime(2600, t + 0.3);
        noiseAt(ac, t, 0.36).connect(filter).connect(envelope(ac.createGain(), t, 0.15, 0.4, 0.18)).connect(out);
    },
};

function playSound(name) {
    if (!sound.enabled || !sound.ctx) return;
    try {
        SOUNDS[name](sound.ctx, sound.out, sound.ctx.currentTime + 0.005);
    } catch (e) {
        // an audio failure must never break the game
    }
}

function setSoundEnabled(on) {
    sound.enabled = on;
    writeStorage('flappy.sound', on ? 'on' : 'off');
    refreshSoundButton();
    if (on) ensureAudio();
    else if (sound.ctx) sound.ctx.suspend();
}

function refreshSoundButton() {
    ui.sound.textContent = sound.enabled ? 'Sound on' : 'Sound off';
    ui.sound.setAttribute('aria-pressed', String(sound.enabled));
}

const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');

migrateLegacyBest();

const game = {
    width: CONFIG.width,
    height: CONFIG.height,
    bird: null,
    pipes: [],
    pipesHidden: 1,
    score: 0,
    best: loadBest(),
    speed: 0,
    groundOffset: 0,
    state: STATE.MENU,
    stateSteps: 0,
    flashStep: -1,
    fade: null,             // { out: true|false, step } while fading to or from black
    canRestart: false,
    newBest: false,
    lastEntry: null,        // this run's leaderboard entry, highlighted in the list
    view: null,             // which overlay screen is showing (null: none)
    prevView: null,         // where Back returns to from Top Scores
    renderScale: 1,         // canvas pixels per playfield pixel
    panelShown: false,      // game over: the score card has slid in
    pipeCrash: false,       // game over: crashed into a pipe (the falling sound follows)
};

const ui = {
    overlay: document.getElementById('overlay'),
    title: document.getElementById('overlayTitle'),
    subtitle: document.getElementById('overlaySubtitle'),
    action: document.getElementById('actionBtn'),
    pause: document.getElementById('pauseBtn'),
    restart: document.getElementById('restartBtn'),
    sound: document.getElementById('soundBtn'),
    scores: document.getElementById('scoresBtn'),
    buttons: document.querySelector('#overlay .buttons'),
    fade: document.getElementById('fade'),
    card: document.getElementById('scoreCard'),
    medal: document.getElementById('medal'),
    medalName: document.getElementById('medalName'),
    cardScore: document.getElementById('cardScore'),
    cardBest: document.getElementById('cardBest'),
    newBest: document.getElementById('newBest'),
    board: document.getElementById('leaderboard'),
    scoreList: document.getElementById('scoreList'),
    noScores: document.getElementById('noScores'),
};

// Scores live in this browser's localStorage. Anything that cannot be saved
// (private mode, blocked, full) is kept in memoryStore for this session and
// merged with what is stored, so other tabs' scores are never overwritten.
function readStorage(key) {
    try {
        const value = localStorage.getItem(key);
        unreadable[key] = false;
        return value;
    } catch (e) {
        unreadable[key] = true;
        return null;
    }
}

function writeStorage(key, value) {
    if (!unreadable[key]) { // never write over data we could not read just now
        try {
            localStorage.setItem(key, value);
            delete memoryStore[key];
            return;
        } catch (e) {
            // full or blocked: keep it in memory below
        }
    }
    memoryStore[key] = value;
}

function parseScores(text) {
    try {
        const list = JSON.parse(text || '[]');
        if (!Array.isArray(list)) return [];
        return list.filter(e => e && Number.isInteger(e.score) && e.score > 0 && typeof e.date === 'string');
    } catch (e) {
        return [];
    }
}

function byScore(a, b) {
    return b.score - a.score || a.date.localeCompare(b.date);
}

// Stored runs plus this session's unsaved ones, best first.
function loadScores() {
    const seen = new Set();
    return [...parseScores(readStorage('flappy.scores')), ...parseScores(memoryStore['flappy.scores'])]
        .filter(e => {
            const key = e.score + '|' + e.date;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .sort(byScore)
        .slice(0, CONFIG.topScores);
}

function loadBest() {
    const saved = Math.max(parseInt(readStorage('flappy.best'), 10) || 0, parseInt(memoryStore['flappy.best'], 10) || 0);
    const top = loadScores()[0];
    return Math.max(saved, top ? top.score : 0);
}

// Adds a finished run to the top scores. Returns its entry if it made the list.
function recordScore(score) {
    const entry = { score, date: new Date().toISOString() };
    const list = loadScores(); // re-read: another tab may have added scores
    list.push(entry);
    list.sort(byScore);
    const top = list.slice(0, CONFIG.topScores);
    writeStorage('flappy.scores', JSON.stringify(top));
    return top.includes(entry) ? entry : null;
}

// Before v8 only the best score was saved, not a list. Carry it over once so
// Top Scores agrees with the Best on the score card (its date is unknown).
function migrateLegacyBest() {
    const saved = parseInt(readStorage('flappy.best'), 10) || 0;
    const list = loadScores();
    if (saved > (list.length ? list[0].score : 0)) {
        list.unshift({ score: saved, date: '' });
        writeStorage('flappy.scores', JSON.stringify(list.slice(0, CONFIG.topScores)));
    }
}

function medalFor(score) {
    const medal = CONFIG.medals.find(m => score >= m.min);
    return medal ? medal.tier : null;
}

function loadImage(src) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`Failed to load ${src}`));
        img.src = src;
    });
}

function loadJSON(src) {
    return fetch(src).then(r => {
        if (!r.ok) throw new Error(`Failed to load ${src} (${r.status})`);
        return r.json();
    });
}

async function loadFont(family, src) {
    try {
        const font = new FontFace(family, `url(${src})`);
        await font.load();
        document.fonts.add(font);
    } catch (e) {
        console.warn('Font failed to load, falling back to sans-serif', e);
    }
}

async function preload() {
    await loadFont('flappy', 'fonts/04b_19/04B_19__.TTF');
    const [ground, bg, spritesheet, tube1, tube2, spritedata] = await Promise.all([
        loadImage('images/ground.png'),
        loadImage('images/bg.png'),
        loadImage('images/bird.png'),
        loadImage('images/tube1.png'),
        loadImage('images/tube2.png'),
        loadJSON('bird.json'),
    ]);
    game.ground = ground;
    game.bg = bg;
    game.tube1 = tube1;
    game.tube2 = tube2;
    game.birdFrames = spritedata.frames.map(f => ({
        img: spritesheet,
        sx: f.position.x,
        sy: f.position.y,
        sw: f.position.w,
        sh: f.position.h,
    }));
}

function randomLowerTop() {
    const p = CONFIG.pipe;
    return p.minLowerTop + Math.floor(Math.random() * (p.maxLowerTop - p.minLowerTop));
}

// Three pipe slots, laid out like the original. They start hidden: the first
// visible pipe appears after the first recycle, about 4 s after the first tap.
function resetPipes() {
    const p = CONFIG.pipe;
    const pitch = p.spacing + p.width;
    const x0 = p.spacing - (p.width >> 1);
    game.pipes = [0, 1, 2].map(i => ({ x: x0 + i * pitch, lowerTop: p.startLowerTop }));
    game.pipesHidden = 1;
}

function resetGame() {
    if (!game.bird) game.bird = new Bird(game);
    game.bird.reset();
    resetPipes();
    game.score = 0;
    game.speed = CONFIG.scrollSpeed;
    game.groundOffset = 0;
    game.flashStep = -1;
    game.canRestart = false;
    game.panelShown = false;
    game.pipeCrash = false;
}

function setState(next) {
    game.state = next;
    game.stateSteps = 0;
    // Back to the game: drop focus from any button so Space flaps again.
    if ((next === STATE.READY || next === STATE.PLAYING) && document.activeElement instanceof HTMLButtonElement) {
        document.activeElement.blur();
    }
    ui.pause.disabled = !(next === STATE.PLAYING || next === STATE.PAUSED);
    ui.pause.textContent = next === STATE.PAUSED ? 'Resume' : 'Pause';
    ui.restart.disabled = next !== STATE.PAUSED; // re-enabled after a crash once restart is allowed
    const views = { menu: 'menu', ready: 'ready', paused: 'paused' };
    showView(views[next] || null); // PLAYING has none; GAMEOVER's screen appears after a delay
}

const VIEWS = {
    menu: { title: 'Flappy Bird', subtitle: 'Space / click / tap to flap', action: 'Play', scores: true },
    ready: { title: 'Get Ready', subtitle: 'Tap, click or press Space', hint: true },
    paused: { title: 'Paused', action: 'Resume' },
    gameover: { title: 'Game Over', action: 'Play Again', scores: true, card: true },
    scores: { title: 'Top Scores', action: 'Back', board: true },
};

function showView(view) {
    game.view = view;
    if (!view) {
        ui.overlay.classList.add('hidden');
        return;
    }
    const v = VIEWS[view];
    ui.title.classList.remove('banner-in');
    ui.card.classList.remove('slide-in', 'invisible');
    ui.buttons.classList.remove('invisible');
    ui.title.textContent = v.title;
    ui.subtitle.textContent = v.subtitle || '';
    ui.subtitle.hidden = !v.subtitle;
    ui.action.textContent = v.action || '';
    ui.action.hidden = !v.action;
    ui.action.disabled = view === 'gameover' && !game.canRestart;
    ui.scores.hidden = !v.scores;
    ui.card.hidden = !v.card;
    ui.board.hidden = !v.board;
    if (v.card) fillScoreCard();
    if (v.board) fillLeaderboard();
    if (view === 'gameover') {
        // As in the original: banner first, then the score card, then the buttons.
        ui.card.classList.toggle('invisible', !game.panelShown);
        ui.buttons.classList.toggle('invisible', !game.canRestart);
    }
    ui.overlay.classList.toggle('hint', !!v.hint);
    ui.overlay.classList.toggle('top', !!v.board);
    ui.overlay.classList.remove('hidden');
}

function fillScoreCard() {
    const tier = medalFor(game.score);
    if (tier) ui.medal.dataset.tier = tier;
    else delete ui.medal.dataset.tier;
    ui.medalName.textContent = tier || 'No medal';
    ui.cardScore.textContent = game.score;
    ui.cardBest.textContent = game.best;
    ui.newBest.hidden = !game.newBest;
}

function formatDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    const options = { month: 'short', day: 'numeric' };
    if (d.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
    return d.toLocaleDateString(undefined, options);
}

function fillLeaderboard() {
    const list = loadScores();
    const latest = game.lastEntry;
    ui.scoreList.replaceChildren(...list.map(e => {
        const li = document.createElement('li');
        if (latest && e.score === latest.score && e.date === latest.date) li.className = 'latest';
        const score = document.createElement('span');
        score.className = 'score';
        score.textContent = e.score;
        const date = document.createElement('span');
        date.className = 'date';
        date.textContent = formatDate(e.date);
        li.append(score, date);
        return li;
    }));
    ui.noScores.hidden = list.length > 0;
}

function openScores() {
    if (game.view !== 'menu' && !(game.view === 'gameover' && game.canRestart)) return;
    game.prevView = game.view;
    playSound('swoosh');
    showView('scores');
}

function closeScores() {
    if (game.view === 'scores') showView(game.prevView || 'menu');
}

function showGameOverScreen() {
    showView('gameover');
    ui.title.classList.add('banner-in');
}

function goReady() {
    resetGame();
    setState(STATE.READY);
}

// Like the original: fade to black, start a new round on Get Ready, fade back in.
// As in the original, a new fade only starts once the previous one has finished.
function fadeToReady() {
    if (game.fade) return;
    playSound('swoosh');
    startFade(true);
}

function startFade(out) {
    game.fade = { out, step: 1 }; // the original advances a new fade once immediately
    applyFade();
}

function fadeAlpha() {
    if (!game.fade) return 0;
    const n = CONFIG.timing.fadeSteps;
    const t = Math.floor(game.fade.step * 100 / n + 1e-6) / 100;
    const eased = Math.pow(t - 1, 3) + 1; // ease-out cubic
    return game.fade.out ? eased : 1 - eased;
}

function applyFade() {
    ui.fade.style.opacity = String(fadeAlpha());
}

function updateFade() {
    if (!game.fade) return;
    game.fade.step++;
    if (game.fade.step >= CONFIG.timing.fadeSteps) {
        const wasOut = game.fade.out;
        game.fade = null;
        if (wasOut) {
            goReady();
            startFade(false);
        }
    }
    applyFade();
}

function startPlaying() {
    setState(STATE.PLAYING);
    game.bird.flap();
    tellSite('start', { best: game.best, text: 'New flight (best ' + game.best + ')', state: runState() });
}

// Space, click or tap on the playfield.
function press() {
    if (game.fade && game.fade.out) return;
    if (game.view === 'scores') {
        closeScores();
        return;
    }
    switch (game.state) {
        case STATE.MENU:
            fadeToReady();
            break;
        case STATE.READY:
            if (game.stateSteps >= CONFIG.timing.readyInputDelay) startPlaying();
            break;
        case STATE.PLAYING:
            game.bird.flap();
            break;
        case STATE.PAUSED:
            setState(STATE.PLAYING);
            break;
        case STATE.GAMEOVER:
            if (game.canRestart) fadeToReady();
            break;
    }
}

function togglePause() {
    if (game.state === STATE.PLAYING) setState(STATE.PAUSED);
    else if (game.state === STATE.PAUSED) setState(STATE.PLAYING);
    saveRun();
}

const SIM_STEP = 1000 / 60;
let lastTime = 0;
let accumulator = SIM_STEP / 2; // half a step of slack so 60 Hz frame jitter can't give 0 or 2 steps

function updateGround() {
    game.groundOffset -= game.speed;
    if (game.groundOffset <= -game.ground.width) game.groundOffset += game.ground.width;
}

function updatePipes() {
    if (game.bird.hovering) return;
    const p = CONFIG.pipe;
    const pipes = game.pipes;
    for (const pipe of pipes) pipe.x -= game.speed;
    // A point counts when the first pipe's leading edge reaches the bird's hitbox edge.
    if (game.speed > 0 && game.pipesHidden <= 0 && (pipes[0].x === game.bird.x || pipes[0].x === game.bird.x - 1)) {
        game.score++;
        playSound('point');
        tellSite('progress', { score: game.score, best: game.best, text: 'Scored ' + game.score + ' (best ' + game.best + ')', state: runState() });
    }
    if (pipes[0].x < -p.width) {
        pipes[0].x = pipes[1].x;
        pipes[0].lowerTop = pipes[1].lowerTop;
        pipes[1].x = pipes[2].x;
        pipes[1].lowerTop = pipes[2].lowerTop;
        pipes[2].x = pipes[1].x + p.spacing + p.width;
        pipes[2].lowerTop = randomLowerTop();
        if (game.pipesHidden > 0) {
            game.pipesHidden--;
            if (game.pipesHidden === 0) {
                pipes[1].x = -p.width;
                pipes[0].x = -p.width;
            }
        }
    }
}

// Inclusive edges: touching counts as a hit.
function overlaps(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax + aw >= bx && ax <= bx + bw && ay + ah >= by && ay <= by + bh;
}

function checkCollisions() {
    if (game.state !== STATE.PLAYING) return;
    const b = game.bird;
    const s = CONFIG.bird.size;
    const p = CONFIG.pipe;
    if (b.y >= CONFIG.groundY - s) {
        crash('ground');
        return;
    }
    if (game.pipesHidden > 0) return;
    for (const pipe of [game.pipes[0], game.pipes[1]]) {
        const upperY = pipe.lowerTop - p.gap - p.height;
        if (overlaps(b.x, b.y, s, s, pipe.x, upperY, p.width, p.height) ||
            overlaps(b.x, b.y, s, s, pipe.x, pipe.lowerTop, p.width, p.height)) {
            crash('pipe');
            return;
        }
    }
}

function crash(kind) {
    game.speed = 0;
    game.bird.dead = true;
    game.pipeCrash = kind === 'pipe';
    game.panelShown = false;
    playSound('hit');
    game.flashStep = 1; // the original advances the new flash once immediately
    game.canRestart = false;
    const previousBest = Math.max(game.best, loadBest()); // another tab may have saved a higher best
    game.newBest = game.score > previousBest;
    game.best = Math.max(previousBest, game.score);
    if (game.newBest) writeStorage('flappy.best', String(game.best));
    game.lastEntry = game.score > 0 ? recordScore(game.score) : null;
    setState(STATE.GAMEOVER);
    const medal = medalFor(game.score);
    tellSite('over', {
        result: 'crash', score: game.score, best: game.best, newBest: game.newBest, hit: kind, medal: medal,
        text: 'Crashed into ' + (kind === 'pipe' ? 'a pipe' : 'the ground') + ' at ' + game.score + (game.newBest ? ', a new best' : ' (best ' + game.best + ')') + (medal ? ', ' + medal + ' medal' : ''),
        state: runState(),
    });
}

// Tells the page around the game (the site's game player), if any, what
// happens: for its commentary. Played in a tab of its own, nothing is sent.
const GAME_ID = 'flappy-bird';

function tellSite(event, detail) {
    if (window.parent === window) return; // (played in a tab of its own: no one to tell)
    try { window.parent.postMessage({ type: 'game-event', game: GAME_ID, event: event, detail: detail || {} }, location.origin); } catch (e) {}
}

// The run in a line, for advice: score, best, and the bird against the next pipe's gap.
function runState() {
    const b = game.bird;
    const s = CONFIG.bird.size;
    const next = game.pipesHidden > 0 ? null : game.pipes.find(p => p.x + CONFIG.pipe.width >= b.x);
    let where = 'no pipes yet';
    if (next) {
        const gapTop = next.lowerTop - CONFIG.pipe.gap;
        const middle = b.y + s / 2 - (gapTop + CONFIG.pipe.gap / 2); // + is below the gap's middle
        const ahead = Math.round(next.x - (b.x + s)); // from the bird's front edge
        where = (ahead > 0 ? 'next gap ' + ahead + ' px ahead' : 'in a gap') + ', bird ' + Math.abs(Math.round(middle)) + ' px ' + (middle > 0 ? 'below' : 'above') + ' its middle';
    }
    return 'score ' + game.score + ', best ' + game.best + ', ' + where + ', ' + (b.dead ? 'crashed' : b.velocity < 0 ? 'rising' : 'falling');
}

function updateFlash() {
    if (game.flashStep >= 0 && game.flashStep < CONFIG.timing.flashSteps) game.flashStep++;
}

function updateGameOver() {
    const t = CONFIG.timing;
    const n = game.stateSteps;
    if (n === t.dieSoundDelay && game.pipeCrash) playSound('die');
    if (n === t.gameOverDelay) {
        showGameOverScreen();
        playSound('swoosh');
    }
    if (n === t.gameOverPanelDelay) {
        game.panelShown = true;
        if (game.view === 'gameover') {
            ui.card.classList.remove('invisible');
            ui.card.classList.add('slide-in');
        }
        playSound('swoosh');
    }
    const restartAt = game.score > 0 ? t.restartDelayScored : t.restartDelay;
    if (!game.canRestart && n >= restartAt) {
        game.canRestart = true;
        if (game.view === 'gameover') {
            ui.action.disabled = false;
            ui.buttons.classList.remove('invisible');
        }
        ui.restart.disabled = false;
    }
}

function step() {
    if (game.state === STATE.PAUSED) return;
    game.stateSteps++;
    updateGround();
    updatePipes();
    game.bird.update();
    checkCollisions();
    updateFlash();
    if (game.state === STATE.GAMEOVER) updateGameOver();
    updateFade();
    if (game.stateSteps % 30 === 0) saveRun();
}

function drawBackground() {
    ctx.drawImage(game.bg, 0, CONFIG.groundY - game.bg.height);
}

function drawPipes() {
    if (game.pipesHidden > 0) return;
    const p = CONFIG.pipe;
    for (const pipe of game.pipes) {
        if (pipe.x >= CONFIG.width) continue;
        ctx.drawImage(game.tube1, pipe.x, pipe.lowerTop - p.gap - p.height);
        ctx.drawImage(game.tube2, pipe.x, pipe.lowerTop);
    }
}

function drawGround() {
    const y = CONFIG.groundY;
    ctx.fillStyle = CONFIG.groundFill;
    ctx.fillRect(0, y, CONFIG.width, CONFIG.height - y);
    for (let x = game.groundOffset; x < CONFIG.width; x += game.ground.width) {
        ctx.drawImage(game.ground, x, y);
    }
}

// Like the original, the score is centred on (144, 100) and is hidden once the
// game-over screen appears.
function drawScore() {
    if (game.state === STATE.MENU) return;
    if (game.state === STATE.GAMEOVER && game.stateSteps >= CONFIG.timing.gameOverDelay) return;
    ctx.font = '56px "flappy", sans-serif';
    ctx.textBaseline = 'alphabetic';
    const text = game.score.toString();
    const m = ctx.measureText(text);
    const x = (CONFIG.width - m.width) / 2;
    const y = 100 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
    ctx.fillStyle = 'black';
    ctx.fillText(text, x + 3, y + 3);
    ctx.fillStyle = 'white';
    ctx.fillText(text, x, y);
}

function drawFlash() {
    const n = CONFIG.timing.flashSteps;
    if (game.flashStep < 0 || game.flashStep >= n) return;
    const t = Math.floor(game.flashStep * 100 / n + 1e-6) / 100;
    const eased = Math.pow(t - 1, 5) + 1;
    ctx.fillStyle = `rgba(255, 255, 255, ${1 - eased})`;
    ctx.fillRect(0, 0, CONFIG.width, CONFIG.height);
}

function render() {
    ctx.setTransform(canvas.width / CONFIG.width, 0, 0, canvas.height / CONFIG.height, 0, 0);
    ctx.imageSmoothingEnabled = false; // keep the pixel art crisp when scaled up
    drawBackground();
    drawPipes();
    drawScore();
    if (game.state !== STATE.MENU) game.bird.show(ctx); // keeps the title text clear
    drawGround();
    drawFlash();
}

// ---------- Carrying a run over to another tab ----------
// A run in progress is kept in the browser's storage (twice a second, and
// when the page is hidden or closed). A page that opens the game in a new
// tab leaves a fresh time stamp under "resume:<this page's path>"; seeing
// one, the game comes back paused at the same spot.
const LIVE_KEY = 'flappy.live';
const BIRD_FIELDS = ['x', 'y', 'velocity', 'gravity', 'angle', 'spin', 'spinAccel', 'dead', 'hovering', 'bobAngle', 'bobOffset'];
const WING_FIELDS = ['loop', 'frameTime', 'timer', 'index', 'done'];

function saveRun() {
    const running = game.state === STATE.PLAYING || game.state === STATE.PAUSED;
    const run = running ? {
        bird: Object.fromEntries(BIRD_FIELDS.map(k => [k, game.bird[k]])),
        wings: Object.fromEntries(WING_FIELDS.map(k => [k, game.bird.wings[k]])),
        pipes: game.pipes,
        pipesHidden: game.pipesHidden,
        score: game.score,
        speed: game.speed,
        groundOffset: game.groundOffset,
    } : null;
    writeStorage(LIVE_KEY, JSON.stringify(run));
}

function wantsResume() {
    try {
        const key = 'resume:' + location.pathname;
        const at = Number(localStorage.getItem(key));
        localStorage.removeItem(key);
        return at > 0 && Date.now() - at < 60000;
    } catch (e) {
        return false;
    }
}

// Returns true if a kept run was put back (paused).
function resumeRun() {
    try {
        const run = JSON.parse(readStorage(LIVE_KEY));
        if (!run || !Array.isArray(run.pipes) || run.pipes.length !== 3) return false;
        Object.assign(game.bird, run.bird);
        Object.assign(game.bird.wings, run.wings);
        game.pipes = run.pipes;
        game.pipesHidden = run.pipesHidden;
        game.score = run.score;
        game.speed = run.speed;
        game.groundOffset = run.groundOffset;
        setState(STATE.PAUSED);
        return true;
    } catch (e) {
        resetGame();
        return false;
    }
}

// Looking away pauses the run: another tab or window, or a click outside the game.
function autoPause() {
    if (game.state === STATE.PLAYING) setState(STATE.PAUSED);
    saveRun();
}

window.addEventListener('pagehide', saveRun);
window.addEventListener('blur', autoPause);
document.addEventListener('visibilitychange', () => { if (document.hidden) autoPause(); });

function loop(now) {
    if (!lastTime) lastTime = now;
    let delta = now - lastTime;
    lastTime = now;
    if (delta > 250) delta = 250;
    accumulator += delta;
    while (accumulator >= SIM_STEP) {
        step();
        accumulator -= SIM_STEP;
    }
    render();
    requestAnimationFrame(loop);
}

function bindInput() {
    window.addEventListener('keydown', e => {
        if (e.ctrlKey || e.metaKey || e.altKey) return; // leave browser shortcuts (e.g. Ctrl+P) alone
        if (e.code === 'Escape') {
            closeScores();
        } else if (e.code === 'KeyM') {
            if (e.repeat) return;
            setSoundEnabled(!sound.enabled);
        } else if (e.code === 'Space') {
            // On a menu screen, Space presses the focused button, as Enter does.
            const el = document.activeElement;
            if (game.view && game.view !== 'ready' && el instanceof HTMLButtonElement && !el.disabled && el.offsetParent) return;
            e.preventDefault();
            if (e.repeat) return;
            press();
        } else if (e.code === 'KeyP') {
            e.preventDefault();
            if (e.repeat) return;
            togglePause();
        }
    });

    canvas.addEventListener('mousedown', e => {
        if (e.button !== 0) return; // left button only
        e.preventDefault();
        press();
    });

    canvas.addEventListener('contextmenu', e => e.preventDefault());

    canvas.addEventListener('touchstart', e => {
        e.preventDefault();
        press();
    }, { passive: false });

    ui.action.addEventListener('click', e => {
        if (e.detail > 1) return; // a double-click's second click lands on the next screen's button
        if (game.fade && game.fade.out) return;
        if (game.view === 'menu') fadeToReady();
        else if (game.view === 'paused') setState(STATE.PLAYING);
        else if (game.view === 'gameover' && game.canRestart) fadeToReady();
        else if (game.view === 'scores') closeScores();
    });

    ui.scores.addEventListener('click', e => {
        if (e.detail > 1) return;
        if (game.fade && game.fade.out) return;
        openScores();
    });

    ui.pause.addEventListener('click', togglePause);
    ui.sound.addEventListener('click', () => setSoundEnabled(!sound.enabled));
    ui.restart.addEventListener('click', () => {
        if (game.fade && game.fade.out) return;
        if (game.state === STATE.PAUSED) {
            goReady(); // abandon the paused run: straight to Get Ready, fading in
            startFade(false);
        } else if (game.state === STATE.GAMEOVER && game.canRestart) {
            fadeToReady();
        }
    });

    const autoPause = () => {
        if (game.state === STATE.PLAYING) setState(STATE.PAUSED);
    };
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) autoPause();
    });
    window.addEventListener('blur', autoPause);
}

// Scale the 288x512 playfield to fill the window. The canvas gets a whole
// number of screen pixels in an exact 9:16 shape and sits on a pixel boundary,
// so it is shown 1:1 and the pixel art stays sharp at any size.
function fitToViewport() {
    const dpr = window.devicePixelRatio || 1;
    const availW = Math.floor(window.innerWidth * dpr);
    const availH = Math.floor(window.innerHeight * dpr);
    const m = Math.max(1, Math.floor(Math.min(availW / 9, availH / 16))); // 288x512 is 9:16
    const w = 9 * m;
    const h = 16 * m;
    if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
    }
    game.renderScale = w / CONFIG.width;
    const left = Math.floor((availW - w) / 2) / dpr;
    const top = Math.floor((availH - h) / 2) / dpr;
    document.getElementById('game').style.transform =
        `translate(${left}px, ${top}px) scale(${w / dpr / CONFIG.width})`;
    if (game.bird && game.birdFrames) render(); // repaint now; resizing clears the canvas
}

// Re-fit when the pixel density changes (e.g. moving to another monitor),
// in case the browser does not also send a resize.
function watchPixelRatio() {
    window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
        .addEventListener('change', () => {
            fitToViewport();
            watchPixelRatio();
        }, { once: true });
}

window.addEventListener('resize', fitToViewport);
fitToViewport();
watchPixelRatio();
refreshSoundButton();
// Capture phase: unlock audio before the game reacts to the same gesture.
['pointerdown', 'keydown', 'touchend'].forEach(type => window.addEventListener(type, ensureAudio, { capture: true, passive: true }));

preload().then(() => {
    resetGame();
    bindInput();
    if (!(wantsResume() && resumeRun())) setState(STATE.MENU);
    startFade(false);
    requestAnimationFrame(loop);
}).catch(err => {
    console.error('Failed to load assets', err);
    ui.title.textContent = 'Error';
    ui.subtitle.textContent = location.protocol === 'file:'
        ? 'Serve the folder over http:// instead of opening the file directly.'
        : 'Could not load the game. Reload to try again.';
    ui.subtitle.hidden = false;
    ui.action.hidden = true;
});
