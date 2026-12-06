console.log('[flappy] build 2026-12-06 v7.3');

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
        gameOverDelay: 34,      // steps from a crash to the game-over screen
        restartDelay: 123,      // steps from a crash until restart is allowed...
        restartDelayScored: 153, // ...or this many when the score is above 0
        flashSteps: 60,         // white crash flash, fades out with an ease-out curve
        fadeSteps: 30,          // black fade out before a new round, and back in after
    },
};

const f32 = Math.fround; // the original does its physics in 32-bit floats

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

const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');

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
};

const ui = {
    overlay: document.getElementById('overlay'),
    title: document.getElementById('overlayTitle'),
    subtitle: document.getElementById('overlaySubtitle'),
    action: document.getElementById('actionBtn'),
    pause: document.getElementById('pauseBtn'),
    restart: document.getElementById('restartBtn'),
    fade: document.getElementById('fade'),
};

function loadBest() {
    try {
        return parseInt(localStorage.getItem('flappy.best'), 10) || 0;
    } catch (e) {
        return 0;
    }
}

function saveBest(value) {
    try {
        localStorage.setItem('flappy.best', String(value));
    } catch (e) {
        // storage unavailable (private mode, blocked): keep the best score for this session only
    }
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
}

function setState(next) {
    game.state = next;
    game.stateSteps = 0;
    ui.pause.disabled = !(next === STATE.PLAYING || next === STATE.PAUSED);
    ui.pause.textContent = next === STATE.PAUSED ? 'Resume' : 'Pause';
    ui.restart.disabled = next !== STATE.PAUSED; // re-enabled after a crash once restart is allowed
    if (next === STATE.MENU) {
        showOverlay('Flappy Bird', 'Space / click / tap to flap', 'Play');
    } else if (next === STATE.READY) {
        showOverlay('Get Ready', 'Tap, click or press Space', null, { hint: true });
    } else if (next === STATE.PAUSED) {
        showOverlay('Paused', '', 'Resume');
    } else {
        hideOverlay(); // PLAYING, and GAMEOVER until its screen appears
    }
}

function showOverlay(title, subtitle, action, { hint = false, actionDisabled = false } = {}) {
    ui.title.textContent = title;
    ui.subtitle.textContent = subtitle;
    ui.subtitle.style.display = subtitle ? '' : 'none';
    ui.action.textContent = action || '';
    ui.action.style.display = action ? '' : 'none';
    ui.action.disabled = actionDisabled;
    ui.overlay.classList.toggle('hint', hint);
    ui.overlay.classList.remove('hidden');
}

function hideOverlay() {
    ui.overlay.classList.add('hidden');
}

function showGameOverScreen() {
    showOverlay('Game Over', `Score ${game.score} · Best ${game.best}`, 'Play Again', { actionDisabled: !game.canRestart });
}

function goReady() {
    resetGame();
    setState(STATE.READY);
}

// Like the original: fade to black, start a new round on Get Ready, fade back in.
// As in the original, a new fade only starts once the previous one has finished.
function fadeToReady() {
    if (game.fade) return;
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
}

// Space, click or tap on the playfield.
function press() {
    if (game.fade && game.fade.out) return;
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
        crash();
        return;
    }
    if (game.pipesHidden > 0) return;
    for (const pipe of [game.pipes[0], game.pipes[1]]) {
        const upperY = pipe.lowerTop - p.gap - p.height;
        if (overlaps(b.x, b.y, s, s, pipe.x, upperY, p.width, p.height) ||
            overlaps(b.x, b.y, s, s, pipe.x, pipe.lowerTop, p.width, p.height)) {
            crash();
            return;
        }
    }
}

function crash() {
    game.speed = 0;
    game.bird.dead = true;
    game.flashStep = 1; // the original advances the new flash once immediately
    game.canRestart = false;
    game.best = Math.max(game.best, loadBest()); // another tab may have saved a higher best
    if (game.score > game.best) {
        game.best = game.score;
        saveBest(game.best);
    }
    setState(STATE.GAMEOVER);
}

function updateFlash() {
    if (game.flashStep >= 0 && game.flashStep < CONFIG.timing.flashSteps) game.flashStep++;
}

function updateGameOver() {
    const t = CONFIG.timing;
    if (game.stateSteps === t.gameOverDelay) showGameOverScreen();
    const restartAt = game.score > 0 ? t.restartDelayScored : t.restartDelay;
    if (!game.canRestart && game.stateSteps >= restartAt) {
        game.canRestart = true;
        ui.action.disabled = false;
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

// The original centres its 44 px tall digits on (144, 100) and stops drawing
// them once the game-over screen appears.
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
    drawBackground();
    drawPipes();
    drawScore();
    if (game.state !== STATE.MENU) game.bird.show(ctx); // keeps the title text clear
    drawGround();
    drawFlash();
}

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
        if (e.code === 'Space') {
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

    ui.action.addEventListener('click', () => {
        if (game.fade && game.fade.out) return;
        if (game.state === STATE.MENU) fadeToReady();
        else if (game.state === STATE.PAUSED) setState(STATE.PLAYING);
        else if (game.state === STATE.GAMEOVER && game.canRestart) fadeToReady();
    });

    ui.pause.addEventListener('click', togglePause);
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

// Shrink the playfield to fit small screens (e.g. phones in landscape).
function fitToViewport() {
    const s = Math.min(1, window.innerWidth / CONFIG.width, window.innerHeight / CONFIG.height);
    document.getElementById('game').style.transform = s < 1 ? `scale(${s})` : '';
}

window.addEventListener('resize', fitToViewport);
fitToViewport();

preload().then(() => {
    resetGame();
    bindInput();
    setState(STATE.MENU);
    startFade(false);
    requestAnimationFrame(loop);
}).catch(err => {
    console.error('Failed to load assets', err);
    ui.title.textContent = 'Error';
    ui.subtitle.textContent = location.protocol === 'file:'
        ? 'Serve the folder over http:// instead of opening the file directly.'
        : 'Could not load the game. Reload to try again.';
    ui.subtitle.style.display = '';
    ui.action.style.display = 'none';
});
