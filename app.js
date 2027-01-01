'use strict';

/* 篩選項目定義 */
const SPEED_DEFS = [
  { key: 'slow', label: '偏慢（<1.7 m/s）', desc: '如 Revenant 未見人、Deogen 貼近、Gallu 虛弱、Aswang 基礎等' },
  { key: 'normal', label: '標準（1.7 m/s）', desc: '一般鬼魂基礎移動速度' },
  { key: 'fast', label: '偏快（>1.7 m/s）', desc: '如 Raiju、Jinn、Hantu 低溫、Dayan 郁動、Deildegast 開獵等' },
  { key: 'variable', label: '隨條件變速', desc: '速度會隨溫度、距離、電箱、裝備、理智、雜物或狀態改變' }
];

const LOS_DEFS = [
  { key: 'standard', label: '有標準 LoS 加速', desc: '持續望住玩家會漸漸加快' },
  { key: 'none', label: '無標準 LoS 加速', desc: 'Hantu、Deildegast、Thaye、Deogen、Kormos（盲眼）等' },
  { key: 'burst', label: '見人極速爆發', desc: 'Revenant（1.0→3.0 m/s）或 Aswang（1.53→約 2.53 m/s）' }
];

const TRAIT_DEFS = [
  { key: 'freezeBreath', label: '凍氣（Hantu）', desc: '關電箱獵殺時口部吐出明顯凍氣' },
  { key: 'shapeshift', label: '獵殺中途換模（Obake）', desc: '獵殺閃爍期間短暫變換鬼模型' },
  { key: 'noLightOn', label: '唔開燈／秒關燈掣（Mare）', desc: '永遠唔會開燈掣，或你開完即被秒關' },
  { key: 'noBreakerOff', label: '無法直接關電箱（Jinn）', desc: '永遠唔會主動關電箱（過載跳電唔計）' },
  { key: 'deogenBehavior', label: '貼近極慢兼全圖知位置（Deogen）', desc: '唔可以匿埋，但行到埋身只有 0.4 m/s' },
  { key: 'onryoFlames', label: '吹熄 3 支火開獵（Onryo）', desc: '吹熄第 3 支火源後無視理智企圖開獵' }
];

const EVIDENCE_DEFS = [
  { key: 'emf5', label: 'EMF 5 級', desc: 'EMF Reading Level 5' },
  { key: 'dots', label: 'D.O.T.S 投影儀', desc: 'D.O.T.S Projector' },
  { key: 'uv', label: '紫外線 UV', desc: 'Ultraviolet' },
  { key: 'freezing', label: '刺骨寒溫', desc: 'Freezing Temperatures' },
  { key: 'orb', label: '靈球', desc: 'Ghost Orb（注意 The Mimic 偽靈球）' },
  { key: 'writing', label: '鬼魂筆記', desc: 'Ghost Writing' },
  { key: 'spiritbox', label: '通靈盒', desc: 'Spirit Box' }
];

const EVIDENCE_LABELS = Object.fromEntries(EVIDENCE_DEFS.map(d => [d.key, d.label]));

/* 全域狀態 */
let ghosts = [];

function createInitialState() {
  return {
    mimicLock: false,
    speed: { slow: 'skip', normal: 'skip', fast: 'skip', variable: 'skip' },
    los: { standard: 'skip', none: 'skip', burst: 'skip' },
    sanityEnabled: false,
    sanityValue: 50,
    gender: 'skip',
    salt: 'skip', // 'skip' | 'stepped' | 'skipped'
    traits: {
      freezeBreath: 'skip',
      shapeshift: 'skip',
      noLightOn: 'skip',
      noBreakerOff: 'skip',
      deogenBehavior: 'skip',
      onryoFlames: 'skip'
    },
    evidences: {
      emf5: 'skip',
      dots: 'skip',
      uv: 'skip',
      freezing: 'skip',
      orb: 'skip',
      writing: 'skip',
      spiritbox: 'skip'
    }
  };
}

let state = createInitialState();
let beepEnabled = false;
let audioCtx = null;
let wakeLockSentinel = null;
let wakeLockWanted = false;

/* 節拍器狀態 */
let bpmTaps = [];
let bpmSuggestedKey = null;

/* 計時器狀態 */
const timers = {
  blind: { running: false, startTime: 0, elapsed: 0, raf: null, hit: new Set() },
  prevent: { running: false, startTime: 0, elapsed: 0, raf: null, hit: new Set() },
  cooldown: { running: false, startTime: 0, elapsed: 0, raf: null, hit: new Set() }
};

/* DOM 快取 */
const el = id => document.getElementById(id);

/* 回饋工具（震動 + 閃光 + 提示音） */
function feedback(pattern = [80], warn = false) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try { navigator.vibrate(pattern); } catch (_) { /* 忽略不支援裝置 */ }
  }
  const overlay = el('flashOverlay');
  if (overlay) {
    overlay.classList.toggle('warn', warn);
    overlay.classList.add('active');
    window.setTimeout(() => overlay.classList.remove('active'), 160);
  }
  if (beepEnabled) {
    playBeep(warn ? 880 : 660, 0.09);
  }
}

function playBeep(freq, duration) {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!audioCtx) audioCtx = new AudioContextClass();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch (_) { /* 靜默忽略 */ }
}

/* HTML 轉義 */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* 動態渲染三態篩選列 */
function renderFilterGroup(containerId, defs, groupName) {
  const container = el(containerId);
  container.innerHTML = defs.map(def => `
    <div class="filter-row" data-row-group="${groupName}" data-row-key="${def.key}">
      <div class="filter-meta">
        <strong>${escapeHtml(def.label)}</strong>
        <span>${escapeHtml(def.desc)}</span>
      </div>
      <div class="tri-group" data-group="${groupName}" data-key="${def.key}">
        <button type="button" class="tri-btn" data-val="match">符合</button>
        <button type="button" class="tri-btn" data-val="exclude">排除</button>
        <button type="button" class="tri-btn active" data-val="skip">略過</button>
      </div>
    </div>
  `).join('');

  container.addEventListener('click', evt => {
    const btn = evt.target.closest('.tri-btn');
    if (!btn) return;
    const groupEl = btn.closest('.tri-group');
    const g = groupEl.dataset.group;
    const k = groupEl.dataset.key;
    const v = btn.dataset.val;
    state[g][k] = v;
    syncFilterUI();
    updateResults();
    if (navigator.vibrate) try { navigator.vibrate(15); } catch (_) {}
  });
}

function syncFilterUI() {
  // 同步 speed / los / traits / evidences
  ['speed', 'los', 'traits', 'evidences'].forEach(group => {
    document.querySelectorAll(`.tri-group[data-group="${group}"]`).forEach(gEl => {
      const key = gEl.dataset.key;
      const current = state[group][key];
      const row = gEl.closest('.filter-row');
      if (row) {
        row.classList.toggle('state-match', current === 'match');
        row.classList.toggle('state-exclude', current === 'exclude');
      }
      gEl.querySelectorAll('.tri-btn').forEach(b => {
        b.classList.toggle('active', b.dataset.val === current);
      });
    });
  });

  // 性別
  const genderRow = el('genderRow');
  if (genderRow) {
    genderRow.classList.toggle('state-match', state.gender === 'match');
    genderRow.classList.toggle('state-exclude', state.gender === 'exclude');
    genderRow.querySelectorAll('.tri-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.val === state.gender);
    });
  }

  // 踩鹽
  const saltGroup = el('saltGroup');
  if (saltGroup) {
    saltGroup.querySelectorAll('.tri-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.salt === state.salt);
    });
    const saltRow = saltGroup.closest('.filter-row');
    saltRow.classList.toggle('state-match', state.salt === 'stepped');
    el('saltWarning').classList.toggle('hidden', state.salt !== 'skipped');
  }

  // 理智滑桿
  el('sanitySlider').value = String(state.sanityValue);
  el('sanityNum').textContent = `${state.sanityValue}%`;
  const sanityStateText = el('sanityStateText');
  if (state.sanityEnabled) {
    sanityStateText.textContent = `已啟用：篩除上限 < ${state.sanityValue}% 的鬼`;
    sanityStateText.classList.add('on');
  } else {
    sanityStateText.textContent = '未啟用（略過）';
    sanityStateText.classList.remove('on');
  }
  document.querySelectorAll('.btn-preset').forEach(b => {
    const val = Number(b.dataset.sanity);
    b.classList.toggle('active', state.sanityEnabled && state.sanityValue === val);
  });

  // 證據啟用數
  const evCount = Object.values(state.evidences).filter(v => v !== 'skip').length;
  el('evidenceActiveBadge').textContent = evCount > 0 ? `已設 ${evCount} 項` : '未啟用';

  // 分頁黃點提示
  const hasSpeed = Object.values(state.speed).some(v => v !== 'skip');
  const hasLos = Object.values(state.los).some(v => v !== 'skip') || state.sanityEnabled;
  const hasTraits = state.gender !== 'skip' || state.salt !== 'skip' || Object.values(state.traits).some(v => v !== 'skip');
  const hasTimer = timers.blind.running || timers.prevent.running || timers.cooldown.running;
  el('dot-speed').classList.toggle('show', hasSpeed);
  el('dot-los').classList.toggle('show', hasLos);
  el('dot-timer').classList.toggle('show', hasTimer);
  el('dot-traits').classList.toggle('show', hasTraits);
  el('dot-evidence').classList.toggle('show', evCount > 0);

  // Mimic 鎖定開關
  const mimicBtn = el('mimicToggleBtn');
  mimicBtn.setAttribute('aria-pressed', String(state.mimicLock));
  el('mimicToggleState').textContent = state.mimicLock ? '已鎖定' : '關';
  el('mimicWarning').classList.toggle('hidden', !state.mimicLock);
}

/* 推理過濾核心 */
function matchesFilters(g) {
  const isMimic = Boolean(g.isMimic);

  // 速度篩選
  for (const [k, v] of Object.entries(state.speed)) {
    if (v === 'skip') continue;
    const has = g.speedTags.includes(k);
    if (v === 'match' && !has) return false;
    if (v === 'exclude' && has && !isMimic) return false;
  }

  // LoS 篩選
  for (const [k, v] of Object.entries(state.los)) {
    if (v === 'skip') continue;
    const has = g.losTags.includes(k);
    if (v === 'match' && !has) return false;
    if (v === 'exclude' && has && !isMimic) return false;
  }

  // 開獵平均理智
  if (state.sanityEnabled) {
    const passesSanity = g.sanityIgnore || g.usesTargetSanity || g.sanityUnknown || g.sanityMax >= state.sanityValue;
    if (!passesSanity) return false;
  }

  // 性別：符合「男性／男模型／男聲」即排除 Banshee 與 Dayan
  if (state.gender === 'match' && g.gender === 'female') {
    return false;
  }

  // 踩鹽
  if (state.salt === 'stepped' && g.id === 'wraith') {
    return false;
  }
  if (state.salt === 'skipped') {
    const canSkipSalt = isMimic || g.traits.includes('saltSkip') || g.traits.includes('saltSkipEnraged');
    if (!canSkipSalt) return false;
  }

  // 特殊特徵
  for (const [k, v] of Object.entries(state.traits)) {
    if (v === 'skip') continue;
    if (v === 'match' && !g.traits.includes(k)) return false;
    if (v === 'exclude' && g.uniqueTraitExcludes.includes(k)) return false;
  }

  // 證據備用
  for (const [k, v] of Object.entries(state.evidences)) {
    if (v === 'skip') continue;
    const has = g.evidences.includes(k);
    if (v === 'match' && !has) return false;
    if (v === 'exclude' && has) return false;
  }

  return true;
}

function updateResults() {
  if (!ghosts.length) return;

  const mimicGhost = ghosts.find(g => g.isMimic);
  let matched = ghosts.filter(matchesFilters);

  // 若開啟 Mimic 置頂鎖定，確保 The Mimic 置頂於最上方
  if (state.mimicLock && mimicGhost) {
    matched = [mimicGhost, ...matched.filter(g => !g.isMimic)];
  }

  const count = matched.length;
  const bar = el('drawerBar');
  const countText = el('candidateCountText');
  const subText = el('candidateSubText');
  const drawerTitle = el('drawerTitle');
  const drawerSubtitle = el('drawerSubtitle');

  bar.classList.remove('single-answer', 'mimic-locked', 'zero-answer');

  if (state.mimicLock && mimicGhost) {
    const others = matched.length - 1;
    bar.classList.add('mimic-locked');
    countText.textContent = `已鎖定置頂：擬態者 The Mimic`;
    subText.textContent = `另外保留 ${others} 隻符合條件的可能模仿對象`;
    drawerTitle.textContent = `已鎖定：The Mimic（參考：${others} 隻）`;
    drawerSubtitle.textContent = '每 30–120 秒會切換模仿對象，切勿單靠一次腳步排除';
  } else if (count === 1) {
    const only = matched[0];
    bar.classList.add('single-answer');
    countText.textContent = `最終答案：${only.nameZh} ${only.nameEn}`;
    subText.textContent = '剩餘候選：1 隻（點擊查看完整驗證法）';
    drawerTitle.textContent = `剩餘候選：1 隻（已高亮答案）`;
    drawerSubtitle.textContent = '請於離場前再次核對關鍵驗證法及偽靈球可能';
  } else if (count === 0) {
    bar.classList.add('zero-answer');
    countText.textContent = '剩餘候選：0 隻';
    subText.textContent = '條件可能互相矛盾，點擊檢查或按重設';
    drawerTitle.textContent = '剩餘候選：0 隻';
    drawerSubtitle.textContent = '請確認有無誤按排除，或係擬態者切換咗行為';
  } else {
    countText.textContent = `剩餘候選：${count} 隻`;
    subText.textContent = '點擊展開候選鬼卡片與關鍵驗證法';
    drawerTitle.textContent = `剩餘候選：${count} 隻`;
    drawerSubtitle.textContent = '顯示中英文名、速度、理智門檻與關鍵驗證法';
  }

  renderCandidateCards(matched, count === 1 && !state.mimicLock);
}

function renderCandidateCards(list, highlightSingle) {
  const container = el('candidateList');
  if (!list.length) {
    container.innerHTML = `
      <div class="empty-state">
        <strong>冇符合條件嘅鬼魂</strong>
        <p>請放寬速度、LoS、特徵或證據條件。如果見到互相矛盾嘅行為（例如先慢後快又換特徵），請留意係咪 <strong>The Mimic</strong>！</p>
      </div>
    `;
    return;
  }

  container.innerHTML = list.map(g => {
    const isPinned = state.mimicLock && g.isMimic;
    const isSingle = highlightSingle;
    const saltAlert = state.salt === 'skipped' && (g.id === 'wraith' || g.id === 'gallu');

    const badges = [];
    if (isPinned) badges.push('<span class="g-badge warn">擬態鎖定置頂</span>');
    if (isSingle) badges.push('<span class="g-badge accent">最終答案</span>');
    if (g.isMimic) badges.push('<span class="g-badge warn">偽靈球</span>');
    if (g.gender === 'female') badges.push('<span class="g-badge danger">僅女性</span>');
    if (saltAlert && g.id === 'wraith') badges.push('<span class="g-badge warn">永遠唔踩鹽</span>');
    if (saltAlert && g.id === 'gallu') badges.push('<span class="g-badge warn">狂暴亦唔踩鹽</span>');
    if (state.sanityEnabled && g.sanityIgnore) badges.push('<span class="g-badge accent">可無視理智</span>');
    if (state.sanityEnabled && g.usesTargetSanity) badges.push('<span class="g-badge accent">個人理智</span>');
    if (state.sanityEnabled && g.sanityUnknown) badges.push('<span class="g-badge warn">門檻待核對</span>');
    if (g.pendingVerify && g.pendingVerify.length) badges.push('<span class="g-badge warn">部分待核對</span>');

    const evText = g.evidences.map(k => {
      const label = EVIDENCE_LABELS[k] || k;
      if (g.fakeOrb && k === 'orb') return `${label}[偽・強制]`;
      if (g.forcedEvidence === k) return `${label}[${g.forcedLabel || '必出'}]`;
      return label;
    }).join(' ／ ');

    const smudgeRow = (g.smudgeBlind || g.smudgePrevent || g.huntCooldown)
      ? `<div class="ghost-stat-row"><dt>聖木冷卻</dt><dd>致盲 ${escapeHtml(g.smudgeBlind)}｜防獵 ${escapeHtml(g.smudgePrevent)}｜冷卻 ${escapeHtml(g.huntCooldown)}</dd></div>`
      : '';

    const pendingRow = (g.pendingVerify && g.pendingVerify.length)
      ? `<div class="ghost-pending">待核對：${escapeHtml(g.pendingVerify.join('、'))}</div>`
      : '';

    return `
      <article class="ghost-card ${isPinned ? 'pinned-mimic' : ''} ${isSingle ? 'highlight-single' : ''} ${saltAlert ? 'salt-alert' : ''}">
        <div class="ghost-card-head">
          <div class="ghost-name">
            <strong>${escapeHtml(g.nameZh)}</strong>
            <span>${escapeHtml(g.nameEn)}</span>
          </div>
          <div class="ghost-badges">${badges.join('')}</div>
        </div>
        <dl class="ghost-stats">
          <div class="ghost-stat-row"><dt>速度</dt><dd>${escapeHtml(g.speedText)}</dd></div>
          <div class="ghost-stat-row"><dt>理智</dt><dd>${escapeHtml(g.sanityText)}</dd></div>
          ${smudgeRow}
          <div class="ghost-stat-row"><dt>證據</dt><dd>${escapeHtml(evText)}</dd></div>
        </dl>
        <div class="ghost-verify"><strong>驗證法：</strong>${escapeHtml(g.verify)}</div>
        ${pendingRow}
      </article>
    `;
  }).join('');
}

/* 抽屜開關 */
function setDrawerOpen(open) {
  el('candidateDrawer').classList.toggle('hidden', !open);
  el('drawerScrim').classList.toggle('hidden', !open);
  el('drawerBar').setAttribute('aria-expanded', String(open));
  el('drawerBarPill').textContent = open ? '收起 ▼' : '展開 ▲';
}

/* 分頁切換 */
function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    const active = btn.dataset.tab === tabName;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `panel-${tabName}`);
  });
  el('workspace').scrollTop = 0;
}

/* 腳步聲節拍器（連續撳 4 下估算 m/s） */
function handleBpmTap() {
  const now = performance.now();
  if (bpmTaps.length && now - bpmTaps[bpmTaps.length - 1] > 3500) {
    bpmTaps = [];
  }
  bpmTaps.push(now);
  if (bpmTaps.length > 6) bpmTaps.shift();

  const pad = el('bpmTapBtn');
  pad.classList.remove('pulse');
  void pad.offsetWidth;
  pad.classList.add('pulse');
  if (navigator.vibrate) try { navigator.vibrate(20); } catch (_) {}

  const count = Math.min(bpmTaps.length, 4);
  el('bpmDots').querySelectorAll('.dot').forEach((d, idx) => {
    d.classList.toggle('on', idx < count);
  });

  if (bpmTaps.length < 4) {
    el('bpmPadLabel').textContent = `撳呢度跟節拍（${bpmTaps.length} / 4）`;
    el('bpmApplyBtn').classList.add('hidden');
    return;
  }

  let sum = 0;
  for (let i = 1; i < bpmTaps.length; i++) {
    sum += bpmTaps[i] - bpmTaps[i - 1];
  }
  const avgMs = sum / (bpmTaps.length - 1);
  const bpm = 60000 / avgMs;
  // Phasmophobia 社群常用線性估算：約 115 BPM ≈ 1.7 m/s
  const estSpeed = Math.max(0.3, Math.min(4.5, 1.7 * (bpm / 115)));

  let clsLabel = '標準 (≈1.7)';
  bpmSuggestedKey = 'normal';
  if (estSpeed < 1.58) {
    clsLabel = '偏慢 (<1.7)';
    bpmSuggestedKey = 'slow';
  } else if (estSpeed > 1.82) {
    clsLabel = '偏快 (>1.7)';
    bpmSuggestedKey = 'fast';
  }

  el('bpmPadLabel').textContent = `已取樣 ${bpmTaps.length} 下（可繼續撳提高準確度）`;
  el('bpmSpeedVal').textContent = `${estSpeed.toFixed(2)} m/s`;
  el('bpmRateVal').textContent = `${Math.round(bpm)} BPM`;
  el('bpmClassVal').textContent = clsLabel;
  const applyBtn = el('bpmApplyBtn');
  applyBtn.textContent = `套用「${clsLabel}」到速度篩選`;
  applyBtn.classList.remove('hidden');
}

function resetBpm() {
  bpmTaps = [];
  bpmSuggestedKey = null;
  el('bpmPadLabel').textContent = '撳呢度跟節拍（0 / 4）';
  el('bpmDots').querySelectorAll('.dot').forEach(d => d.classList.remove('on'));
  el('bpmSpeedVal').textContent = '—';
  el('bpmRateVal').textContent = '—';
  el('bpmClassVal').textContent = '—';
  el('bpmApplyBtn').classList.add('hidden');
}

/* Deildegast 雜物減速計算器 */
function updateClutter(n) {
  const clamped = Math.max(0, Math.min(26, Number(n) || 0));
  const speed = Math.max(0.4, 3.0 - 0.1 * clamped);
  el('clutterSlider').value = String(clamped);
  el('clutterCount').textContent = String(clamped);
  el('clutterSpeed').textContent = `${speed.toFixed(1)} m/s`;

  const statusEl = el('clutterStatus');
  statusEl.classList.remove('fast', 'slow');
  if (clamped === 0) {
    statusEl.textContent = '開獵最高速（>1.7 m/s）';
    statusEl.classList.add('fast');
  } else if (clamped >= 26) {
    statusEl.textContent = '已達最低下限 0.4 m/s（<1.7 m/s）';
    statusEl.classList.add('slow');
  } else if (speed > 1.701) {
    statusEl.textContent = `比標準快（>${1.7} m/s，再移 ${13 - clamped} 件即等於 1.7 m/s）`;
    statusEl.classList.add('fast');
  } else if (Math.abs(speed - 1.7) < 0.01) {
    statusEl.textContent = '與標準速度相同（1.7 m/s）';
  } else {
    statusEl.textContent = `比標準慢（<1.7 m/s，仲差 ${26 - clamped} 件到下限）`;
    statusEl.classList.add('slow');
  }
}

/* 計時器系統 */
function stopTimer(name, resetDisplay = false) {
  const t = timers[name];
  if (t.raf) {
    cancelAnimationFrame(t.raf);
    t.raf = null;
  }
  t.running = false;
  el(`card-${name}`).classList.remove('running');
  if (resetDisplay) {
    t.elapsed = 0;
    t.hit.clear();
    updateTimerDOM(name, 0);
    el(`${name}Milestones`).querySelectorAll('.milestone').forEach(m => {
      m.classList.remove('reached', 'warn-hit');
    });
    const insight = el(`${name}Insight`);
    if (insight) {
      insight.textContent = '';
      insight.classList.add('hidden');
    }
  }
  syncFilterUI();
}

function startTimer(name) {
  stopTimer(name, true);
  const t = timers[name];
  t.running = true;
  t.startTime = performance.now();
  el(`card-${name}`).classList.add('running');
  feedback([35], false);
  syncFilterUI();

  const tick = now => {
    if (!t.running) return;
    t.elapsed = (now - t.startTime) / 1000;
    updateTimerDOM(name, t.elapsed);
    checkTimerMilestones(name, t.elapsed);

    // 自動上限停止避免背景一直跑
    if (name === 'blind' && t.elapsed >= 12) { stopTimer('blind', false); return; }
    if (name === 'prevent' && t.elapsed >= 180) { stopTimer('prevent', false); return; }
    if (name === 'cooldown' && t.elapsed >= 25) { stopTimer('cooldown', false); return; }

    t.raf = requestAnimationFrame(tick);
  };
  t.raf = requestAnimationFrame(tick);
}

function updateTimerDOM(name, sec) {
  if (name === 'blind') {
    el('blindReadout').textContent = `${sec.toFixed(1)}s`;
    el('blindBar').style.width = `${Math.min(100, (sec / 8) * 100)}%`;
  } else if (name === 'prevent') {
    const rem = Math.max(0, 180 - sec);
    el('preventReadout').textContent = `${Math.ceil(rem)}s`;
    el('preventSub').textContent = `目標 180s（已過 ${sec.toFixed(0)}s）`;
    el('preventBar').style.width = `${Math.min(100, (sec / 180) * 100)}%`;
  } else if (name === 'cooldown') {
    const rem = Math.max(0, 25 - sec);
    el('cooldownReadout').textContent = `${rem.toFixed(1)}s`;
    el('cooldownSub').textContent = `目標 25s（已過 ${sec.toFixed(1)}s）`;
    el('cooldownBar').style.width = `${Math.min(100, (sec / 25) * 100)}%`;
  }
}

function checkTimerMilestones(name, sec) {
  const milestones = {
    blind: [4, 5, 6, 7.5],
    prevent: [60, 90, 180],
    cooldown: [20, 25]
  }[name];

  const t = timers[name];
  milestones.forEach(mark => {
    if (sec >= mark && !t.hit.has(mark)) {
      t.hit.add(mark);
      const chip = el(`${name}Milestones`).querySelector(`.milestone[data-sec="${mark}"]`);
      if (chip) chip.classList.add('reached');
      feedback(mark === milestones[milestones.length - 1] ? [100, 60, 120] : [70], mark === 60 || mark === 20 || mark === 7.5);
    }
  });
}

/* 螢幕常亮 Wake Lock */
async function acquireWakeLock() {
  if (!('wakeLock' in navigator)) {
    alert('此瀏覽器唔支援「螢幕常亮」（Wake Lock），請喺系統設定調長自動鎖屏時間。');
    wakeLockWanted = false;
    el('wakeLockBtn').setAttribute('aria-pressed', 'false');
    return;
  }
  try {
    wakeLockSentinel = await navigator.wakeLock.request('screen');
    el('wakeLockBtn').setAttribute('aria-pressed', 'true');
    wakeLockSentinel.addEventListener('release', () => {
      if (!wakeLockWanted) {
        el('wakeLockBtn').setAttribute('aria-pressed', 'false');
      }
    });
  } catch (_) {
    wakeLockWanted = false;
    el('wakeLockBtn').setAttribute('aria-pressed', 'false');
  }
}

async function toggleWakeLock() {
  if (wakeLockWanted) {
    wakeLockWanted = false;
    if (wakeLockSentinel) {
      try { await wakeLockSentinel.release(); } catch (_) {}
      wakeLockSentinel = null;
    }
    el('wakeLockBtn').setAttribute('aria-pressed', 'false');
  } else {
    wakeLockWanted = true;
    await acquireWakeLock();
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeLockWanted) {
    acquireWakeLock();
  }
});

/* 重設本局 */
function resetAll() {
  state = createInitialState();
  resetBpm();
  updateClutter(0);
  stopTimer('blind', true);
  stopTimer('prevent', true);
  stopTimer('cooldown', true);
  setDrawerOpen(false);
  syncFilterUI();
  updateResults();
  feedback([30, 30], false);
}

/* 綁定事件 */
function bindEvents() {
  // 分頁
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // 頂部控制
  el('mimicToggleBtn').addEventListener('click', () => {
    state.mimicLock = !state.mimicLock;
    syncFilterUI();
    updateResults();
    feedback([40], state.mimicLock);
  });

  el('wakeLockBtn').addEventListener('click', toggleWakeLock);
  el('resetBtn').addEventListener('click', resetAll);

  // 性別
  el('genderRow').addEventListener('click', evt => {
    const btn = evt.target.closest('.tri-btn');
    if (!btn) return;
    state.gender = btn.dataset.val;
    syncFilterUI();
    updateResults();
  });

  // 踩鹽
  el('saltGroup').addEventListener('click', evt => {
    const btn = evt.target.closest('.tri-btn');
    if (!btn) return;
    state.salt = btn.dataset.salt;
    syncFilterUI();
    updateResults();
  });

  // 理智滑桿
  el('sanitySlider').addEventListener('input', evt => {
    state.sanityEnabled = true;
    state.sanityValue = Number(evt.target.value);
    syncFilterUI();
    updateResults();
  });
  el('sanityClearBtn').addEventListener('click', () => {
    state.sanityEnabled = false;
    syncFilterUI();
    updateResults();
  });
  document.querySelectorAll('.btn-preset').forEach(btn => {
    btn.addEventListener('click', () => {
      state.sanityEnabled = true;
      state.sanityValue = Number(btn.dataset.sanity);
      syncFilterUI();
      updateResults();
    });
  });

  // 節拍器
  el('bpmTapBtn').addEventListener('click', handleBpmTap);
  el('bpmResetBtn').addEventListener('click', resetBpm);
  el('bpmApplyBtn').addEventListener('click', () => {
    if (!bpmSuggestedKey) return;
    state.speed[bpmSuggestedKey] = 'match';
    syncFilterUI();
    updateResults();
    feedback([40], false);
  });

  // 雜物減速計算器
  el('clutterSlider').addEventListener('input', evt => updateClutter(evt.target.value));
  el('clutterMinus').addEventListener('click', () => updateClutter(Number(el('clutterSlider').value) - 1));
  el('clutterPlus').addEventListener('click', () => updateClutter(Number(el('clutterSlider').value) + 1));
  el('clutterResetBtn').addEventListener('click', () => updateClutter(0));

  // 計時器提示音
  el('beepToggleBtn').addEventListener('click', () => {
    beepEnabled = !beepEnabled;
    el('beepToggleBtn').setAttribute('aria-pressed', String(beepEnabled));
    el('beepToggleBtn').textContent = beepEnabled ? '提示音：開' : '提示音：關';
    if (beepEnabled) playBeep(660, 0.08);
  });

  // 三個大掣計時器
  el('blindStartBtn').addEventListener('click', () => startTimer('blind'));
  el('blindStopBtn').addEventListener('click', () => stopTimer('blind', false));

  el('preventStartBtn').addEventListener('click', () => startTimer('prevent'));
  el('preventStopBtn').addEventListener('click', () => stopTimer('prevent', true));
  el('preventHuntBtn').addEventListener('click', () => {
    const s = timers.prevent.elapsed;
    stopTimer('prevent', false);
    const insight = el('preventInsight');
    insight.classList.remove('hidden');
    if (s <= 0.1) {
      insight.textContent = '請先按下「開始防獵倒數」，再於開獵時撳呢個掣。';
    } else if (s < 60) {
      insight.textContent = `於 ${s.toFixed(1)}s 開獵（<60s）：可能係十字架/非該鬼被聖木燒中，請再核對距離。`;
    } else if (s < 90) {
      insight.textContent = `於 ${s.toFixed(1)}s 開獵（60–90s）：強指標係 Demon（或模仿 Demon 嘅擬態者）！可排除 Spirit。`;
    } else if (s < 180) {
      insight.textContent = `於 ${s.toFixed(1)}s 開獵（90–180s）：已排除 Spirit（一般 90s 後可開獵）。`;
    } else {
      insight.textContent = `超過 180s 開獵：無法單靠時間排除 Spirit／一般／Demon。`;
    }
    feedback([90], true);
  });

  el('cooldownStartBtn').addEventListener('click', () => startTimer('cooldown'));
  el('cooldownStopBtn').addEventListener('click', () => stopTimer('cooldown', true));
  el('cooldownHuntBtn').addEventListener('click', () => {
    const s = timers.cooldown.elapsed;
    stopTimer('cooldown', false);
    const insight = el('cooldownInsight');
    insight.classList.remove('hidden');
    if (s <= 0.1) {
      insight.textContent = '請先按下「開始冷卻計時」，再於下次開獵時撳呢個掣。';
    } else if (s < 20) {
      insight.textContent = `相隔 ${s.toFixed(1)}s（<20s）：可能撳遲咗／撳早咗或屬特殊觸發（如 Onryo 吹熄 3 支火），請再核對。`;
    } else if (s < 25) {
      insight.textContent = `相隔 ${s.toFixed(1)}s（20–25s）：強指標係 Demon（或模仿 Demon 嘅擬態者）！`;
    } else {
      insight.textContent = `相隔 ${s.toFixed(1)}s（≥25s）：屬於一般獵殺冷卻範圍。`;
    }
    feedback([90], true);
  });

  // 摺疊式證據備用
  el('evidenceAccordionBtn').addEventListener('click', () => {
    const btn = el('evidenceAccordionBtn');
    const expanded = btn.getAttribute('aria-expanded') === 'true';
    btn.setAttribute('aria-expanded', String(!expanded));
    el('evidenceBody').classList.toggle('hidden', expanded);
  });

  // 抽屜
  el('drawerBar').addEventListener('click', () => {
    const open = el('drawerBar').getAttribute('aria-expanded') === 'true';
    setDrawerOpen(!open);
  });
  el('drawerCloseBtn').addEventListener('click', () => setDrawerOpen(false));
  el('drawerScrim').addEventListener('click', () => setDrawerOpen(false));
}

/* 註冊 Service Worker（離線支援） */
function registerSW() {
  const badge = el('offlineBadge');
  if (!('serviceWorker' in navigator)) {
    badge.textContent = '無離線快取';
    return;
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(() => { badge.textContent = '離線就緒'; })
      .catch(() => { badge.textContent = '需 HTTP 啟動離線'; });
  });
}

/* 啟動初始化 */
async function init() {
  renderFilterGroup('speedFilters', SPEED_DEFS, 'speed');
  renderFilterGroup('losFilters', LOS_DEFS, 'los');
  renderFilterGroup('traitFilters', TRAIT_DEFS, 'traits');
  renderFilterGroup('evidenceFilters', EVIDENCE_DEFS, 'evidences');
  bindEvents();
  updateClutter(0);
  syncFilterUI();
  registerSW();

  try {
    const res = await fetch('./ghosts.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    ghosts = await res.json();
    updateResults();
  } catch (err) {
    el('candidateCountText').textContent = '載入 ghosts.json 失敗';
    el('candidateSubText').textContent = '請用本機伺服器或安裝為 PWA 開啟';
    el('candidateList').innerHTML = `
      <div class="empty-state">
        <strong>無法讀取 ghosts.json</strong>
        <p>${escapeHtml(err.message)}。若直接雙擊本機 HTML（file://），瀏覽器會阻擋 fetch，請經由 HTTPS / localhost 開啟以啟用離線 PWA 功能。</p>
      </div>
    `;
  }
}

init();
