/* ============================================================
   OGame: Idle Colony (MVP) — Game Logic & UI
   ============================================================

   ARCHITECTURE OVERVIEW
   ─────────────────────
   Transition System:
     navigate(screen) performs an animated tab switch via CSS classes:
       1. Determine direction (left/right) based on tab index order.
       2. Apply exit animation class to screen-container.
       3. After exit duration, swap innerHTML and apply enter animation.
     render() does an instant (non-animated) content update for use
     after state changes (upgrades, claims, etc.).

   Bottom Sheet (Building Detail):
     openSheet(contentHTML) / closeSheet() control a slide-up panel.
     - The sheet panel supports drag-to-close via pointer events.
     - Dragging down past 100px threshold closes the sheet.
     - Backdrop click also closes.

   Modal (Confirmations):
     openModal(icon, title, text, label, callback, purple)
     closeModal() — also triggered by ESC key and backdrop click.
     Uses backdrop blur + scale-in animation.

   Toast:
     showToast(message, type) — slides in from top, auto-dismisses
     after 2.8s. Multiple toasts stack vertically.

   All animations use transform/opacity for GPU performance and
   respect prefers-reduced-motion via CSS media query.
   ============================================================ */


// ─── CONSTANTS ──────────────────────────────

const BUILDINGS = {
  metalMine:    { name: 'Metal Mine',    icon: '⛏️', baseProd: 2,   baseCost: { metal: 30 },  produces: 'metal',  reqEnergy: 1, reqWorkers: 1, desc: 'Extracts metal from the planet\'s crust. Higher levels yield more ore per second.' },
  energyPlant:  { name: 'Energy Plant',  icon: '⚡',  baseProd: 3,   baseCost: { metal: 25 },  produces: 'energy', reqEnergy: 0, reqWorkers: 1, desc: 'Generates energy to power your colony\'s infrastructure and mining operations.' },
  farm:         { name: 'Farm',          icon: '🌾',  baseProd: 1.5, baseCost: { metal: 20 },  produces: 'food',   reqEnergy: 1, reqWorkers: 1, desc: 'Produces food to sustain and grow your population. Essential for colony expansion.' },
  habitat:      { name: 'Habitat',       icon: '🏠',  baseProd: 5,   baseCost: { metal: 40 },  produces: 'housing', reqEnergy: 1, reqWorkers: 0, desc: 'Provides housing for colonists. Each level increases maximum population capacity.' },
};

const GLOBAL_UPGRADES = [
  { id: 'prodOpt',  name: 'Production Optimization', icon: '🔧', desc: '+5% all production per level', baseCost: 100, effect: 0.05 },
  { id: 'expEff',   name: 'Expedition Efficiency',   icon: '🚀', desc: '+5% expedition rewards per level', baseCost: 120, effect: 0.05 },
  { id: 'growthOpt', name: 'Growth Optimization',     icon: '🧬', desc: '+5% population growth per level', baseCost: 80,  effect: 0.05 },
];

const SHIPS = [
  { id: 'scout',       name: 'Scout',       icon: '🛸', duration: 120, rewardMetal: 80,  rewardPop: 0 },
  { id: 'transporter', name: 'Transporter', icon: '🚢', duration: 300, rewardMetal: 250, rewardPop: 2 },
];

// ─── ASSET MAPPINGS (buildingId/shipId → local image path) ──

const BUILDING_IMAGES = {
  metalMine:   './images/metall_mine.png',
  energyPlant: './images/energie_reaktor.png',
  farm:        './images/kristal_mine.png', // TODO: FARM_ART — using kristal_mine.png as placeholder
  habitat:     './images/lifeform_wohnraum.png',
};

const SHIP_IMAGES = {
  scout:       './images/schiff_transporter1.png',
  transporter: './images/schiff_transporter2.png',
};

const COST_GROWTH = 1.6;
const PROD_GROWTH = 1.25;
const OFFLINE_CAP_SECONDS = 4 * 60 * 60;
const POP_GROWTH_RATE = 0.15;
const ENERGY_PENALTY = 0.7;

const TAB_ORDER = ['planet', 'expeditions', 'upgrades', 'highscore'];
const EXIT_DURATION = 140;   // ms — matches --dur-fast
const ENTER_DURATION = 250;  // ms — matches --dur-normal

const LEADERBOARD = [
  { rank: 1,  name: 'xXDarkLordXx',  pts: 12450 },
  { rank: 2,  name: 'StarConqueror',  pts: 11200 },
  { rank: 3,  name: 'NebulaPrime',    pts: 9870  },
  { rank: 4,  name: 'CosmicVoyager',  pts: 8300  },
  { rank: 5,  name: 'You',            pts: 0     },
  { rank: 6,  name: 'IronFleet42',    pts: 5100  },
  { rank: 7,  name: 'VoidWalker',     pts: 4200  },
  { rank: 8,  name: 'PlanetEater',    pts: 3050  },
  { rank: 9,  name: 'AstroNomad',     pts: 1800  },
  { rank: 10, name: 'SpaceCadet',     pts: 920   },
];


// ─── STATE ──────────────────────────────────

function defaultState() {
  return {
    resources: { metal: 50, energy: 10, food: 5 },
    population: 3,
    buildings: { metalMine: 1, energyPlant: 1, farm: 1, habitat: 1 },
    upgrades: { prodOpt: 0, expEff: 0, growthOpt: 0 },
    expedition: { status: 'idle', ship: null, startTime: null, endTime: null },
    expeditionsSent: 0,
    boosts: { doubleProd: null, offlineBonus: null },
    lastTick: Date.now(),
  };
}

let state = loadState();
let currentScreen = 'planet';
let isNavigating = false;
let selectedShip = null;
const scrollPositions = {};


// ─── PERSISTENCE ────────────────────────────

function saveState() {
  state.lastTick = Date.now();
  localStorage.setItem('ogame_idle_state', JSON.stringify(state));
}

function loadState() {
  try {
    const raw = localStorage.getItem('ogame_idle_state');
    if (raw) {
      const s = JSON.parse(raw);
      const def = defaultState();
      return {
        ...def, ...s,
        resources: { ...def.resources, ...s.resources },
        buildings: { ...def.buildings, ...s.buildings },
        upgrades: { ...def.upgrades, ...s.upgrades },
        boosts: { ...def.boosts, ...(s.boosts || {}) },
        expedition: { ...def.expedition, ...s.expedition },
      };
    }
  } catch (e) { /* ignore */ }
  return defaultState();
}

function resetState() {
  localStorage.removeItem('ogame_idle_state');
  state = defaultState();
  currentScreen = 'planet';
  closeSheet();
  render();
  showToast('State reset!', 'info');
}


// ─── GAME CALCULATIONS ─────────────────────

function getBuildingCost(key) {
  const b = BUILDINGS[key];
  return Math.floor(b.baseCost.metal * Math.pow(COST_GROWTH, state.buildings[key]));
}

function getBuildingProduction(key) {
  const b = BUILDINGS[key];
  const level = state.buildings[key];
  if (level === 0) return 0;
  return +(b.baseProd * Math.pow(PROD_GROWTH, level - 1)).toFixed(2);
}

function getUpgradeCost(idx) {
  const u = GLOBAL_UPGRADES[idx];
  return Math.floor(u.baseCost * Math.pow(COST_GROWTH, state.upgrades[u.id]));
}

function getHousingCap() {
  return state.buildings.habitat * 5;
}

function getWorkersUsed() {
  let w = 0;
  for (const [key, cfg] of Object.entries(BUILDINGS)) {
    if (state.buildings[key] > 0) w += cfg.reqWorkers * state.buildings[key];
  }
  return w;
}

function getEnergyBalance() {
  const produced = getBuildingProduction('energyPlant');
  let consumed = 0;
  for (const [key, cfg] of Object.entries(BUILDINGS)) {
    if (key !== 'energyPlant' && state.buildings[key] > 0) {
      consumed += cfg.reqEnergy * state.buildings[key];
    }
  }
  return +(produced - consumed).toFixed(2);
}

function isEnergyShortage() {
  return getEnergyBalance() < 0;
}

function getProductionMultiplier() {
  let mult = 1;
  mult += state.upgrades.prodOpt * GLOBAL_UPGRADES[0].effect;
  if (isEnergyShortage()) mult *= ENERGY_PENALTY;
  if (state.boosts.doubleProd && Date.now() < state.boosts.doubleProd) mult *= 2;
  return mult;
}

function getNetProduction(resource) {
  const mult = getProductionMultiplier();
  if (resource === 'metal')  return +(getBuildingProduction('metalMine') * mult).toFixed(2);
  if (resource === 'energy') return +getEnergyBalance().toFixed(2);
  if (resource === 'food')   return +(getBuildingProduction('farm') * mult).toFixed(2);
  return 0;
}

function getTotalPoints() {
  let pts = 0;
  for (const key of Object.keys(BUILDINGS)) pts += state.buildings[key] * 10;
  for (const u of GLOBAL_UPGRADES) pts += state.upgrades[u.id] * 15;
  pts += Math.floor(state.resources.metal / 10);
  pts += state.expeditionsSent * 25;
  return pts;
}

function getBuildingLevelSum() {
  let sum = 0;
  for (const key of Object.keys(BUILDINGS)) sum += state.buildings[key];
  return sum;
}


// ─── GAME TICK ──────────────────────────────

function tick(dt) {
  const mult = getProductionMultiplier();
  state.resources.metal += getBuildingProduction('metalMine') * mult * dt;
  state.resources.food += getBuildingProduction('farm') * mult * dt;
  state.resources.energy = getEnergyBalance();

  const cap = getHousingCap();
  if (state.population < cap && state.resources.food > 0) {
    const growthMult = 1 + state.upgrades.growthOpt * GLOBAL_UPGRADES[2].effect;
    const growth = POP_GROWTH_RATE * growthMult * dt;
    state.population = Math.min(cap, state.population + growth);
    state.resources.food = Math.max(0, state.resources.food - state.population * 0.05 * dt);
  }

  state.resources.metal = Math.max(0, state.resources.metal);
  state.resources.food = Math.max(0, state.resources.food);

  if (state.expedition.status === 'running' && Date.now() >= state.expedition.endTime) {
    state.expedition.status = 'finished';
  }
}

function gameLoop() {
  const now = Date.now();
  const dt = Math.min((now - state.lastTick) / 1000, 1.5);
  tick(dt);
  state.lastTick = now;
  saveState();
  renderResourceBar();
  renderEnergyWarning();
  if (currentScreen === 'expeditions') renderExpeditionTimerOnly();
}


// ─── OFFLINE CATCH-UP ───────────────────────

function processOffline() {
  const saved = loadState();
  const elapsed = (Date.now() - saved.lastTick) / 1000;
  if (elapsed < 5) return null;
  const dt = Math.min(elapsed, OFFLINE_CAP_SECONDS);
  const mult = getProductionMultiplier() * (state.boosts.offlineBonus && Date.now() < state.boosts.offlineBonus ? 1.5 : 1);
  const metalGain = getBuildingProduction('metalMine') * mult * dt;
  const foodGain = getBuildingProduction('farm') * mult * dt;
  state.resources.metal += metalGain;
  state.resources.food += foodGain;
  state.lastTick = Date.now();
  saveState();
  if (metalGain > 1 || foodGain > 1) {
    return { elapsed: dt, metal: metalGain, food: foodGain };
  }
  return null;
}


// ─── ACTIONS ────────────────────────────────

function upgradeBuilding(key) {
  const cost = getBuildingCost(key);
  if (state.resources.metal >= cost) {
    state.resources.metal -= cost;
    state.buildings[key]++;
    saveState();
    showToast(`${BUILDINGS[key].name} upgraded to Lv ${state.buildings[key]}!`, 'success');
    render();
    // Pulse glow on the building tile
    const el = document.querySelector(`[data-building="${key}"]`);
    if (el) {
      el.classList.add('upgrade-pulse');
      setTimeout(() => el.classList.remove('upgrade-pulse'), 700);
    }
  } else {
    showToast('Not enough Metal!', 'error');
  }
}

function purchaseUpgrade(idx) {
  const u = GLOBAL_UPGRADES[idx];
  const cost = getUpgradeCost(idx);
  if (state.resources.metal >= cost) {
    state.resources.metal -= cost;
    state.upgrades[u.id]++;
    saveState();
    showToast(`${u.name} upgraded to Lv ${state.upgrades[u.id]}!`, 'success');
    render();
    // Pulse on the card
    setTimeout(() => {
      const cards = document.querySelectorAll('.upgrade-card');
      if (cards[idx]) {
        cards[idx].classList.add('upgrade-pulse');
        setTimeout(() => cards[idx].classList.remove('upgrade-pulse'), 700);
      }
    }, 50);
  } else {
    showToast('Not enough Metal!', 'error');
  }
}

function startExpedition(shipId) {
  const ship = SHIPS.find(s => s.id === shipId);
  if (!ship || state.expedition.status !== 'idle') return;
  const now = Date.now();
  state.expedition = { status: 'running', ship: shipId, startTime: now, endTime: now + ship.duration * 1000 };
  state.expeditionsSent++;
  saveState();
  showToast(`${ship.name} launched!`, 'info');
  render();
}

function claimExpedition() {
  if (state.expedition.status !== 'finished') return;
  const ship = SHIPS.find(s => s.id === state.expedition.ship);
  if (!ship) return;
  const effMult = 1 + state.upgrades.expEff * GLOBAL_UPGRADES[1].effect;
  const metalReward = Math.floor(ship.rewardMetal * effMult);
  const popReward = ship.rewardPop;
  state.resources.metal += metalReward;
  state.population = Math.min(getHousingCap(), state.population + popReward);
  state.expedition = { status: 'idle', ship: null, startTime: null, endTime: null };
  saveState();
  showToast(`Expedition complete! +${formatNum(metalReward)} Metal` + (popReward > 0 ? ` +${popReward} Pop` : ''), 'success');
  render();
}

function instantExpedition() {
  if (state.expedition.status !== 'running') return;
  state.expedition.endTime = Date.now();
  state.expedition.status = 'finished';
  saveState();
  render();
}


// ─── AD MOCK ACTIONS ────────────────────────

function showAdModal(type) {
  let title, text, onConfirm;
  if (type === 'doubleProd') {
    title = '2x Production (4h)';
    text = 'Watch a short ad to double all resource production for 4 hours?';
    onConfirm = () => {
      state.boosts.doubleProd = Date.now() + 4 * 3600000;
      saveState();
      showToast('2x Production activated for 4h!', 'success');
      render();
    };
  } else if (type === 'instantExp') {
    title = 'Instant Expedition';
    text = 'Watch a short ad to instantly complete the current expedition?';
    onConfirm = () => {
      instantExpedition();
      showToast('Expedition completed instantly!', 'success');
    };
  } else if (type === 'offlineBonus') {
    title = 'Offline +50%';
    text = 'Watch a short ad to get +50% offline production for 4 hours?';
    onConfirm = () => {
      state.boosts.offlineBonus = Date.now() + 4 * 3600000;
      saveState();
      showToast('Offline +50% activated!', 'success');
      render();
    };
  }
  openModal('🎬', 'Watch Ad?', `<strong>${title}</strong><br>${text}`, 'Watch', onConfirm, true);
}


// ─── TOAST SYSTEM ───────────────────────────

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };
  t.innerHTML = `<span>${icons[type] || ''}</span><span>${message}</span>`;
  container.appendChild(t);
  setTimeout(() => { if (t.parentNode) t.remove(); }, 3000);
}


// ─── MODAL SYSTEM ───────────────────────────

let modalConfirmCallback = null;

function openModal(icon, title, text, confirmLabel, onConfirm, purple = false) {
  modalConfirmCallback = onConfirm;
  const overlay = document.getElementById('modal-overlay');
  overlay.querySelector('.modal-icon').textContent = icon;
  overlay.querySelector('.modal-title').textContent = title;
  overlay.querySelector('.modal-text').innerHTML = text;
  const confirmBtn = overlay.querySelector('.modal-confirm');
  confirmBtn.textContent = confirmLabel;
  confirmBtn.className = 'modal-confirm' + (purple ? ' purple' : '');
  overlay.classList.add('open');
}

function closeModal() {
  document.getElementById('modal-overlay').classList.remove('open');
  modalConfirmCallback = null;
}

function confirmModal() {
  if (modalConfirmCallback) modalConfirmCallback();
  closeModal();
}


// ─── BOTTOM SHEET SYSTEM ────────────────────

let sheetDragging = false;
let sheetStartY = 0;
let sheetDragY = 0;

function openSheet(contentHTML) {
  const overlay = document.getElementById('sheet-overlay');
  const body = document.getElementById('sheet-body');
  body.innerHTML = contentHTML;
  overlay.classList.add('open');
}

function closeSheet() {
  const overlay = document.getElementById('sheet-overlay');
  const panel = document.getElementById('sheet-panel');
  overlay.classList.remove('open');
  // Reset any drag transform
  if (panel) panel.style.transform = '';
}

function setupSheetDrag() {
  const panel = document.getElementById('sheet-panel');
  const overlay = document.getElementById('sheet-overlay');
  const backdrop = overlay.querySelector('.sheet-backdrop');
  if (!panel) return;

  // Drag from handle area (top 52px)
  panel.addEventListener('pointerdown', (e) => {
    const rect = panel.getBoundingClientRect();
    if (e.clientY - rect.top > 52) return;
    sheetDragging = true;
    sheetStartY = e.clientY;
    sheetDragY = 0;
    panel.style.transition = 'none';
    panel.setPointerCapture(e.pointerId);
  });

  panel.addEventListener('pointermove', (e) => {
    if (!sheetDragging) return;
    const dy = e.clientY - sheetStartY;
    if (dy < 0) { sheetDragY = 0; return; }
    sheetDragY = dy;
    panel.style.transform = `translateY(${dy}px)`;
    // Fade backdrop with drag
    const opacity = Math.max(0, 1 - dy / 300);
    backdrop.style.opacity = opacity;
  });

  panel.addEventListener('pointerup', () => {
    if (!sheetDragging) return;
    sheetDragging = false;
    panel.style.transition = '';
    backdrop.style.opacity = '';
    if (sheetDragY > 100) {
      closeSheet();
    } else {
      panel.style.transform = '';
    }
  });

  // Close on backdrop click
  backdrop.addEventListener('click', closeSheet);
}


// ─── STATUS BAR ─────────────────────────────

function renderStatusBar() {
  const el = document.getElementById('status-bar');
  if (!el) return;
  const now = new Date();
  const h = now.getHours().toString().padStart(2, '0');
  const m = now.getMinutes().toString().padStart(2, '0');
  el.innerHTML = `
    <span class="sb-time">${h}:${m}</span>
    <span class="sb-icons">
      <span>●●●●○</span>
      <span>▐██▌</span>
    </span>
  `;
}


// ─── UTILITY HELPERS ────────────────────────

function formatNum(n) {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M';
  if (n >= 10000) return (n / 1000).toFixed(1) + 'K';
  if (n >= 1000) return (n / 1000).toFixed(2) + 'K';
  return Math.floor(n).toString();
}

function formatRate(n) {
  if (Math.abs(n) < 0.01) return '+0';
  const sign = n >= 0 ? '+' : '';
  return sign + n.toFixed(1) + '/s';
}

function formatTime(seconds) {
  seconds = Math.max(0, Math.floor(seconds));
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

function formatTimeLong(seconds) {
  seconds = Math.max(0, Math.floor(seconds));
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}


// ─── SPRITE ICON AUTO-DETECTION ────────────────
// Loads spriteset.png, measures icon grid, injects CSS with correct background-position

function initSpriteIcons() {
  const img = new Image();
  img.onload = function () {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    // Detect rows: wide strip = single row, squarish aspect = 2 rows
    const rows = (w / h < 4) ? 2 : 1;
    const iconH = Math.round(h / rows);
    const cols = Math.round(w / iconH);
    const displaySize = 18; // px — display size in resource bar
    const bgW = displaySize * cols;
    const bgH = displaySize * rows;

    // Sprite column mapping (0-indexed, left-to-right)
    // Order: Metal(0) Crystal(1) Deuterium(2) Energy(3) [skip 4-5] Food/Plant(cols-2) Life(cols-1)
    const map = {
      metal: 0,
      crystal: 1,
      deuterium: 2,
      energy: 3,
      food: cols - 2,
      life: cols - 1,
    };

    let css = `.resIcon{background-size:${bgW}px ${bgH}px}\n`;
    for (const [name, col] of Object.entries(map)) {
      css += `.icon-${name}{background-position:-${col * displaySize}px 0}\n`;
    }

    const style = document.createElement('style');
    style.id = 'sprite-icons';
    style.textContent = css;
    document.head.appendChild(style);
  };
  img.onerror = function () {
    // Sprite sheet missing — emoji fallbacks remain via .resource-icon
    console.warn('spriteset.png not found, keeping emoji fallbacks');
  };
  img.src = './images/spriteset.png';
}


// ─── NAVIGATION / ROUTER ────────────────────

function navigate(screen) {
  if (screen === currentScreen || isNavigating) return;
  isNavigating = true;

  const container = document.getElementById('screen-container');
  const oldIdx = TAB_ORDER.indexOf(currentScreen);
  const newIdx = TAB_ORDER.indexOf(screen);
  const goingRight = newIdx > oldIdx;

  // Save current scroll
  scrollPositions[currentScreen] = container.scrollTop;

  // Check reduced motion
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (prefersReduced) {
    // Instant swap
    currentScreen = screen;
    renderScreenContent();
    container.scrollTop = scrollPositions[screen] || 0;
    renderNavBar();
    isNavigating = false;
    return;
  }

  // Exit animation
  container.classList.add(goingRight ? 'exit-left' : 'exit-right');

  // Update nav immediately for responsiveness
  currentScreen = screen;
  renderNavBar();

  setTimeout(() => {
    // Remove exit class
    container.classList.remove('exit-left', 'exit-right');

    // Render new content
    renderScreenContent();

    // Enter animation
    container.classList.add(goingRight ? 'enter-from-right' : 'enter-from-left');

    // Restore scroll
    container.scrollTop = scrollPositions[screen] || 0;

    setTimeout(() => {
      container.classList.remove('enter-from-right', 'enter-from-left');
      isNavigating = false;
    }, ENTER_DURATION);
  }, EXIT_DURATION);
}

function openBuildingDetail(key) {
  const cfg = BUILDINGS[key];
  const level = state.buildings[key];
  const cost = getBuildingCost(key);
  const canAfford = state.resources.metal >= cost;
  const prod = getBuildingProduction(key);
  const nextProd = +(cfg.baseProd * Math.pow(PROD_GROWTH, level)).toFixed(2);
  const energyNeeded = cfg.reqEnergy * (level + 1);
  const workersNeeded = cfg.reqWorkers * (level + 1);
  const energyOk = getEnergyBalance() + (cfg.produces === 'energy' ? (nextProd - prod) : 0) - cfg.reqEnergy >= 0 || cfg.produces === 'energy';
  const workersOk = Math.floor(state.population) - getWorkersUsed() >= cfg.reqWorkers || cfg.reqWorkers === 0;

  const content = `
    <div class="sheet-header">
      <div class="sh-icon">${BUILDING_IMAGES[key] ? `<img class="sheet-thumb" src="${BUILDING_IMAGES[key]}" alt="" onerror="this.style.display='none'">` : cfg.icon}</div>
      <div>
        <div class="sh-title">${cfg.name}</div>
        <div class="sh-subtitle">Level ${level}</div>
      </div>
    </div>
    <div class="sheet-content">
      <p class="detail-desc">${cfg.desc}</p>

      <div class="detail-stats">
        <div class="stat-card">
          <div class="stat-label">Current Level</div>
          <div class="stat-value">${level}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Upgrade Cost</div>
          <div class="stat-value cost">${formatNum(cost)} ⛏️</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Current ${cfg.produces === 'housing' ? 'Capacity' : 'Output'}</div>
          <div class="stat-value">${cfg.produces === 'housing' ? level * 5 + ' pop' : prod.toFixed(1) + '/s'}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Next Level ${cfg.produces === 'housing' ? 'Capacity' : 'Output'}</div>
          <div class="stat-value">${cfg.produces === 'housing' ? (level + 1) * 5 + ' pop' : nextProd.toFixed(1) + '/s'}</div>
        </div>
      </div>

      <div class="detail-reqs">
        <h4>Requirements for Level ${level + 1}</h4>
        <div class="req-row">
          <span>Metal</span>
          <span class="${canAfford ? 'req-ok' : 'req-fail'}">${formatNum(cost)} / ${formatNum(state.resources.metal)} ${canAfford ? '✓' : '✗'}</span>
        </div>
        ${cfg.reqEnergy > 0 ? `<div class="req-row">
          <span>Energy Needed</span>
          <span class="${energyOk ? 'req-ok' : 'req-fail'}">+${cfg.reqEnergy}/level ${energyOk ? '✓' : '✗'}</span>
        </div>` : ''}
        ${cfg.reqWorkers > 0 ? `<div class="req-row">
          <span>Workers Needed</span>
          <span class="${workersOk ? 'req-ok' : 'req-fail'}">${cfg.reqWorkers}/level (${Math.floor(state.population) - getWorkersUsed()} avail) ${workersOk ? '✓' : '✗'}</span>
        </div>` : ''}
      </div>

      <div class="detail-effects">
        <h4>Effects at Level ${level + 1}</h4>
        <div class="effect-row">
          <span>${cfg.produces === 'housing' ? 'Max Population' : 'Production'}</span>
          <span class="effect-val">${cfg.produces === 'housing' ? (level + 1) * 5 + ' pop' : nextProd.toFixed(1) + '/s'}</span>
        </div>
        ${cfg.reqEnergy > 0 ? `<div class="effect-row">
          <span>Total Energy Usage</span>
          <span class="effect-val">${energyNeeded}</span>
        </div>` : ''}
        ${cfg.reqWorkers > 0 ? `<div class="effect-row">
          <span>Total Workers</span>
          <span class="effect-val">${workersNeeded}</span>
        </div>` : ''}
      </div>
    </div>
    <div class="sheet-footer">
      <button class="upgrade-btn" onclick="upgradeBuildingFromSheet('${key}')" ${!canAfford ? 'disabled' : ''}>
        ${canAfford ? `<span class="btn-glow"></span>Upgrade to Level ${level + 1}` : `Insufficient Metal (${formatNum(cost)} needed)`}
      </button>
    </div>
  `;

  openSheet(content);
}

function upgradeBuildingFromSheet(key) {
  upgradeBuilding(key);
  closeSheet();
}


// ─── RENDER FUNCTIONS ───────────────────────

/** Full render (no animation) — used after state changes */
function render() {
  renderScreenContent();
  renderResourceBar();
  renderEnergyWarning();
  renderNavBar();
}

/** Render only the current screen's content */
function renderScreenContent() {
  const container = document.getElementById('screen-container');
  if (!container) return;
  const prevScroll = container.scrollTop;
  switch (currentScreen) {
    case 'planet':      container.innerHTML = renderPlanetScreen(); break;
    case 'expeditions': container.innerHTML = renderExpeditionsScreen(); break;
    case 'upgrades':    container.innerHTML = renderUpgradesScreen(); break;
    case 'highscore':   container.innerHTML = renderHighscoreScreen(); break;
  }
  requestAnimationFrame(() => {
    container.scrollTop = prevScroll;
  });
}


// ── Resource Bar ──

function renderResourceBar() {
  const bar = document.getElementById('resource-bar');
  if (!bar) return;
  const metalRate = getNetProduction('metal');
  const energyBal = getEnergyBalance();
  const foodRate = getNetProduction('food');
  bar.innerHTML = `
    <div class="resource-item">
      <span class="resIcon icon-metal"></span>
      <span class="resource-value">${formatNum(state.resources.metal)}</span>
      <span class="resource-label">Metal</span>
      <span class="resource-rate">${formatRate(metalRate)}</span>
    </div>
    <div class="resource-item">
      <span class="resIcon icon-energy"></span>
      <span class="resource-value">${energyBal >= 0 ? '+' : ''}${energyBal.toFixed(1)}</span>
      <span class="resource-label">Energy</span>
      <span class="resource-rate ${energyBal < 0 ? 'negative' : ''}">${energyBal < 0 ? 'DEFICIT' : 'OK'}</span>
    </div>
    <div class="resource-item">
      <span class="resIcon icon-food"></span>
      <span class="resource-value">${formatNum(state.resources.food)}</span>
      <span class="resource-label">Food</span>
      <span class="resource-rate">${formatRate(foodRate)}</span>
    </div>
    <div class="resource-item">
      <span class="resIcon icon-life"></span>
      <span class="resource-value">${Math.floor(state.population)}/${getHousingCap()}</span>
      <span class="resource-label">Pop</span>
      <span class="resource-rate">${getWorkersUsed()}W used</span>
    </div>
  `;
}


// ── Energy Warning ──

function renderEnergyWarning() {
  const banner = document.getElementById('energy-warning');
  if (!banner) return;
  if (isEnergyShortage()) {
    banner.classList.add('visible');
    banner.innerHTML = '⚠️ Energy Shortage! Production reduced by 30%';
  } else {
    banner.classList.remove('visible');
  }
}


// ── Bottom Nav ──

function renderNavBar() {
  const nav = document.getElementById('bottom-nav');
  if (!nav) return;
  const tabs = [
    { id: 'planet',      icon: '🪐', label: 'Planet' },
    { id: 'expeditions', icon: '🚀', label: 'Expeditions' },
    { id: 'upgrades',    icon: '🔬', label: 'Upgrades' },
    { id: 'highscore',   icon: '🏆', label: 'Highscore' },
  ];
  nav.innerHTML = tabs.map(t => `
    <button class="nav-tab ${currentScreen === t.id ? 'active' : ''}" onclick="navigate('${t.id}')">
      <span class="nav-icon">${t.icon}</span>
      <span>${t.label}</span>
    </button>
  `).join('');
}


// ── Planet Screen ──

function renderPlanetScreen() {
  const isDoubleActive = state.boosts.doubleProd && Date.now() < state.boosts.doubleProd;
  const isOfflineActive = state.boosts.offlineBonus && Date.now() < state.boosts.offlineBonus;

  let html = `
    <div class="planet-container">
      <div>
        <div class="planet-visual"></div>
        <div class="planet-name">Colony Alpha-7</div>
      </div>
    </div>

    <div class="section-label">Buildings</div>
    <div class="building-grid">
  `;

  for (const [key, cfg] of Object.entries(BUILDINGS)) {
    const level = state.buildings[key];
    const prod = getBuildingProduction(key);
    const cost = getBuildingCost(key);
    const canAfford = state.resources.metal >= cost;
    const prodLabel = cfg.produces === 'housing' ? `Cap: ${level * 5} pop` : `${prod.toFixed(1)} ${cfg.produces}/s`;

    html += `
      <div class="building-tile" data-building="${key}" onclick="openBuildingDetail('${key}')">
        <div class="tile-header">
          <div class="tile-icon">${BUILDING_IMAGES[key] ? `<img class="tile-thumb" src="${BUILDING_IMAGES[key]}" alt="" onerror="this.style.display='none'">` : cfg.icon}</div>
          <div>
            <div class="tile-name">${cfg.name}</div>
            <div class="tile-level">Lv ${level}</div>
          </div>
        </div>
        <div class="tile-prod">${prodLabel}</div>
        <button class="tile-btn" onclick="event.stopPropagation(); upgradeBuilding('${key}')" ${!canAfford ? 'disabled' : ''}>
          Upgrade · ${formatNum(cost)} ⛏️
        </button>
      </div>
    `;
  }

  html += `</div>`;

  html += `
    <div class="section-label">Boosts</div>
    <div class="ad-buttons">
      <button class="ad-btn ${isDoubleActive ? 'active-boost' : ''}" onclick="showAdModal('doubleProd')">
        <span class="ad-icon">📺</span>
        ${isDoubleActive ? '2x ACTIVE' : '2x Prod (4h)'}
      </button>
      <button class="ad-btn" onclick="showAdModal('instantExp')">
        <span class="ad-icon">📺</span>
        Instant Expedition
      </button>
      <button class="ad-btn ${isOfflineActive ? 'active-boost' : ''}" onclick="showAdModal('offlineBonus')">
        <span class="ad-icon">📺</span>
        ${isOfflineActive ? '+50% ACTIVE' : 'Offline +50%'}
      </button>
    </div>
  `;

  html += renderDevSection();
  return html;
}


// ── Expeditions Screen ──

function renderExpeditionsScreen() {
  const exp = state.expedition;
  let html = `<div class="screen-title">Expeditions</div>`;
  html += `<div class="expedition-card">`;

  if (exp.status === 'idle') {
    html += `
      <div class="exp-status idle">● Slot Available</div>
      <p style="font-size:13px;color:var(--text-secondary);margin-bottom:12px;">Choose a ship and launch an expedition to gather resources.</p>
      <div class="section-label">Select Ship</div>
      <div class="ship-selector" id="ship-selector">
    `;
    for (const ship of SHIPS) {
      html += `
        <div class="ship-option" data-ship="${ship.id}" onclick="selectShip('${ship.id}')">
          ${SHIP_IMAGES[ship.id] ? `<img class="ship-img" src="${SHIP_IMAGES[ship.id]}" alt="${ship.name}" onerror="this.style.display='none'">` : `<span class="ship-icon">${ship.icon}</span>`}
          <span class="ship-name">${ship.name}</span>
          <span class="ship-time">${formatTimeLong(ship.duration)}</span>
          <span class="ship-reward">${formatNum(ship.rewardMetal)} ⛏️${ship.rewardPop > 0 ? ` +${ship.rewardPop} 👥` : ''}</span>
        </div>
      `;
    }
    html += `</div>`;
    html += `<button class="primary-btn mt-12" id="launch-btn" onclick="launchSelectedShip()" disabled>Select a ship first</button>`;
  } else if (exp.status === 'running') {
    const ship = SHIPS.find(s => s.id === exp.ship);
    const remaining = Math.max(0, (exp.endTime - Date.now()) / 1000);
    const total = (exp.endTime - exp.startTime) / 1000;
    const progress = Math.min(100, ((total - remaining) / total) * 100);
    html += `
      <div class="exp-status running">● In Progress — ${ship ? ship.name : ''}</div>
      <div class="exp-timer" id="exp-timer">${formatTime(remaining)}</div>
      <div class="exp-progress"><div class="exp-progress-fill" id="exp-progress" style="width:${progress}%"></div></div>
      <div class="exp-reward-preview">
        <div class="reward-label">Expected Reward</div>
        <div class="reward-value">${ship ? formatNum(Math.floor(ship.rewardMetal * (1 + state.upgrades.expEff * 0.05))) : '?'} ⛏️${ship && ship.rewardPop > 0 ? ' + ' + ship.rewardPop + ' 👥' : ''}</div>
      </div>
      <button class="secondary-btn" onclick="showAdModal('instantExp')">📺 Instant Return (Ad)</button>
    `;
  } else if (exp.status === 'finished') {
    const ship = SHIPS.find(s => s.id === exp.ship);
    const effMult = 1 + state.upgrades.expEff * 0.05;
    html += `
      <div class="exp-status finished">● Expedition Complete!</div>
      <div class="exp-reward-preview">
        <div class="reward-label">Rewards</div>
        <div class="reward-value">${ship ? formatNum(Math.floor(ship.rewardMetal * effMult)) : '?'} ⛏️${ship && ship.rewardPop > 0 ? ' + ' + ship.rewardPop + ' 👥' : ''}</div>
      </div>
      <button class="primary-btn claim" onclick="claimExpedition()">Claim Rewards</button>
    `;
  }

  html += `</div>`;

  html += `
    <div class="card" style="text-align:center;margin-top:8px;">
      <div style="font-size:10px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.08em;">Total Expeditions Sent</div>
      <div style="font-size:20px;font-weight:700;color:var(--neon-green);margin-top:4px;">${state.expeditionsSent}</div>
    </div>
  `;

  return html;
}

function renderExpeditionTimerOnly() {
  if (state.expedition.status !== 'running') return;
  const timerEl = document.getElementById('exp-timer');
  const progressEl = document.getElementById('exp-progress');
  if (!timerEl) return;
  const remaining = Math.max(0, (state.expedition.endTime - Date.now()) / 1000);
  const total = (state.expedition.endTime - state.expedition.startTime) / 1000;
  const progress = Math.min(100, ((total - remaining) / total) * 100);
  timerEl.textContent = formatTime(remaining);
  if (progressEl) progressEl.style.width = progress + '%';
  if (remaining <= 0 && state.expedition.status === 'running') {
    state.expedition.status = 'finished';
    saveState();
    render();
  }
}

function selectShip(id) {
  selectedShip = id;
  document.querySelectorAll('.ship-option').forEach(el => {
    el.classList.toggle('selected', el.dataset.ship === id);
  });
  const btn = document.getElementById('launch-btn');
  if (btn) {
    btn.disabled = false;
    const ship = SHIPS.find(s => s.id === id);
    btn.textContent = `Launch ${ship.name} (${formatTimeLong(ship.duration)})`;
  }
}

function launchSelectedShip() {
  if (selectedShip) {
    startExpedition(selectedShip);
    selectedShip = null;
  }
}


// ── Upgrades Screen ──

function renderUpgradesScreen() {
  let html = `<div class="screen-title">Global Upgrades</div>`;
  html += `<p style="font-size:12px;color:var(--text-muted);margin-bottom:14px;">Permanent colony-wide improvements. Cost Metal to upgrade.</p>`;

  GLOBAL_UPGRADES.forEach((u, idx) => {
    const level = state.upgrades[u.id];
    const cost = getUpgradeCost(idx);
    const canAfford = state.resources.metal >= cost;
    const totalEffect = (level * u.effect * 100).toFixed(0);

    html += `
      <div class="upgrade-card">
        <div class="ug-icon">${u.icon}</div>
        <div class="ug-info">
          <div class="ug-name">${u.name}</div>
          <div class="ug-desc">${u.desc}</div>
          <div class="ug-level">Lv ${level} · +${totalEffect}% total</div>
          <div class="ug-cost">Cost: ${formatNum(cost)} ⛏️</div>
        </div>
        <button class="ug-btn" onclick="purchaseUpgrade(${idx})" ${!canAfford ? 'disabled' : ''}>
          ${canAfford ? 'Upgrade' : 'Need ⛏️'}
        </button>
      </div>
    `;
  });

  return html;
}


// ── Highscore Screen ──

function renderHighscoreScreen() {
  const myPts = getTotalPoints();
  const myBldSum = getBuildingLevelSum();

  const board = LEADERBOARD.map(r => ({ ...r }));
  const youRow = board.find(r => r.name === 'You');
  if (youRow) youRow.pts = myPts;
  board.sort((a, b) => b.pts - a.pts);
  board.forEach((r, i) => r.rank = i + 1);

  let html = `<div class="screen-title">Highscore</div>`;

  html += `
    <div class="player-stats">
      <div class="player-stat-card">
        <div class="ps-val">${formatNum(myPts)}</div>
        <div class="ps-label">Total Points</div>
      </div>
      <div class="player-stat-card">
        <div class="ps-val">${myBldSum}</div>
        <div class="ps-label">Bld Levels</div>
      </div>
      <div class="player-stat-card">
        <div class="ps-val">${state.expeditionsSent}</div>
        <div class="ps-label">Expeditions</div>
      </div>
    </div>
  `;

  html += `<table class="highscore-table"><thead><tr><th>#</th><th>Commander</th><th>Points</th></tr></thead><tbody>`;
  for (const row of board) {
    const isPlayer = row.name === 'You';
    const rankCell = row.rank <= 3 ? `<img class="medal-img" src="./images/medal_${row.rank}.png" alt="#${row.rank}">` : row.rank;
    html += `<tr class="${isPlayer ? 'player-row' : ''}"><td>${rankCell}</td><td>${isPlayer ? '► You' : row.name}</td><td>${formatNum(row.pts)}</td></tr>`;
  }
  html += `</tbody></table>`;
  html += `<button class="submit-score-btn" onclick="showToast('Score submitted successfully!', 'success')">Submit Score</button>`;

  return html;
}


// ── Dev Section ──

function renderDevSection() {
  return `
    <div class="dev-section">
      <button class="dev-toggle" onclick="this.nextElementSibling.classList.toggle('open')">
        <span>🛠 Dev / Info</span>
        <span>▼</span>
      </button>
      <div class="dev-content">
        <h4>How to Open</h4>
        Open <code>index.html</code> directly in a browser (no server needed). Works best on Chrome/Edge. On desktop it renders inside a 390×844 phone frame.

        <h4>How to Reset</h4>
        <button class="reset-btn" onclick="resetState()">Reset All Data</button>
        <br>Or run in console: <code>localStorage.removeItem('ogame_idle_state')</code>

        <h4>What's Mocked</h4>
        • Ad reward buttons: no real ads — clicking "Watch" applies the effect.<br>
        • Highscore "Submit": no backend — shows a success toast only.<br>
        • Leaderboard: static dummy data, except "You" row updates live.<br>
        • Expedition rewards are deterministic (no RNG, no failures).<br>
        • Offline catch-up grants up to 4h of production on return.<br>
        • Workers are auto-assigned; no manual assignment needed.<br>
        • Energy shortage flag at &lt;0 balance applies a visual -30% label.

        <h4>UX Features</h4>
        • Animated tab transitions (slide + fade).<br>
        • Building detail opens as a drag-to-close bottom sheet.<br>
        • Modals use backdrop blur + scale-in animation.<br>
        • Close modals with ESC key or backdrop click.<br>
        • Status bar shows real time. Phone frame on desktop.<br>
        • Respects <code>prefers-reduced-motion</code>.

        <h4>State</h4>
        All game state is stored in <code>localStorage</code> under key <code>ogame_idle_state</code>. Persists across reloads.
      </div>
    </div>
  `;
}


// ─── OFFLINE WELCOME BANNER ─────────────────

function showOfflineBanner(data) {
  const app = document.getElementById('app');
  const el = document.createElement('div');
  el.className = 'offline-banner';
  el.id = 'offline-banner';
  el.innerHTML = `
    <div class="offline-box">
      <div class="ob-icon">🌙</div>
      <div class="ob-title">Welcome Back, Commander!</div>
      <div class="ob-text">Your colony produced resources while you were away (${formatTimeLong(data.elapsed)}).</div>
      <div class="ob-resources">+${formatNum(data.metal)} <span class="resIcon icon-metal"></span> Metal &nbsp; +${formatNum(data.food)} <span class="resIcon icon-food"></span> Food</div>
      <button onclick="document.getElementById('offline-banner').remove()">Collect & Continue</button>
    </div>
  `;
  app.appendChild(el);
}


// ─── GLOBAL EVENT LISTENERS ─────────────────

function setupGlobalListeners() {
  // ESC to close modal or sheet
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const modal = document.getElementById('modal-overlay');
      if (modal.classList.contains('open')) {
        closeModal();
        return;
      }
      const sheet = document.getElementById('sheet-overlay');
      if (sheet.classList.contains('open')) {
        closeSheet();
      }
    }
  });

  // Close modal on backdrop click (any click outside the modal box)
  const modalOverlay = document.getElementById('modal-overlay');
  modalOverlay.addEventListener('click', (e) => {
    if (!e.target.closest('.modal-box')) {
      closeModal();
    }
  });
}


// ─── INIT ───────────────────────────────────

function init() {
  // Process offline gains
  const offlineData = processOffline();

  // Init sprite icons from spriteset.png (auto-detects grid, injects CSS)
  initSpriteIcons();

  // Render status bar
  renderStatusBar();

  // Initial render
  render();

  // Setup systems
  setupSheetDrag();
  setupGlobalListeners();

  // Show offline banner if applicable
  if (offlineData) {
    setTimeout(() => showOfflineBanner(offlineData), 400);
  }

  // Game loop (1 tick/second)
  setInterval(gameLoop, 1000);

  // Refresh screen content every 5s for cost/afford updates
  setInterval(() => render(), 5000);

  // Update status bar clock every 30s
  setInterval(renderStatusBar, 30000);
}

document.addEventListener('DOMContentLoaded', init);
