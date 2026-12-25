// Study Timer — splits a study session into focus blocks with breaks between them.

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'study-timer-v1';

// ---------- Persistent state ----------

// Set when the saved data couldn't be read: { copy } is the storage key it was put aside under,
// or null if that failed, and then nothing is saved over it.
let unreadable = null;

const state = load() || {
  settings: { hours: 1, minutes: 0, focusLen: 25, shortLen: 5, longLen: 15, longEvery: 4 },
  tasks: [],     // { id, text, done }
  session: null, // { blocks, index, endsAt, pausedRemaining, startedAt, focusedMs, pausedAt?, stretches?, lastStudied? }
};
// Fields added after the first version; fill them in for saved data from older versions.
state.history ??= {};        // { 'YYYY-MM-DD': { subjectId | 'none': focused milliseconds } }
state.sessionCount ??= 0;
state.settings.dailyGoal ??= 60; // minutes
state.settings.autoStartFocus ??= true; // off: after a break, the next focus block waits for "I'm back"
state.settings.theme ??= 'system'; // 'system' (match Windows), 'light' or 'dark'
state.subjects ??= [];       // { id, name, color (0–7, see --subj-N in styles.css), hidden, deleted? } (deleted ones are also hidden)
state.settings.subjectId ??= null; // last subject picked on the start screen
state.sessionLog ??= [];     // 'YYYY-MM-DD' of each completed session (older sessions weren't logged)
state.achievements ??= {};   // { achievementId: ISO date it was unlocked }
// Session details the history doesn't keep, for achievements. Only counted from this version on.
state.records = { tasksDone: 0, earlyStarts: 0, lateStarts: 0, longestSessionMs: 0, ...state.records };
state.settings.sound ??= {};       // chime: a key of CHIMES; volume: 0–1
state.settings.sound.chime ??= 'bells';
state.settings.sound.volume ??= 0.7;
state.settings.sound.muted ??= false;
state.settings.noBreaks ??= false; // on: the whole session is one focus block, with no breaks
state.plans ??= [];   // { id, name, type: 'Exam' | 'Project', subjectId, created, deadline: 'YYYY-MM-DD', needMin, auto?, weekends?, pinned? }
                      // auto: kept balanced (rebalancePlan); weekends: balanced plans also use Saturdays and Sundays;
                      // pinned: the days you set yourself
state.daysOff ??= []; // ['YYYY-MM-DD']: days balanced plans skip (you can still plan them by hand)
state.planned ??= {}; // { 'YYYY-MM-DD': { planId: minutes planned that day } }
state.planHistory ??= {}; // { 'YYYY-MM-DD': { planId: focused ms } }: the sessions you did for each plan
state.settings.planId ??= null; // plan the next session counts toward: a plan id, 'none', or null to pick one automatically
state.settings.reminder ??= { mode: 'off', time: '18:00' }; // planner reminder: 'off', 'start' or 'time'
// Days saved before subjects existed were plain totals; keep them as "no subject".
for (const [k, v] of Object.entries(state.history)) {
  if (typeof v === 'number') state.history[k] = { none: v };
}

function load() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
    const data = JSON.parse(raw);
    if (typeof data === 'object' && !Array.isArray(data)) return data; // null on a first start
  } catch { /* unreadable: handled below */ }
  if (raw) keepCopy(raw);
  return null;
}
// Puts data that can't be read aside, before the app's next save replaces it.
function keepCopy(raw) {
  const copy = `${STORAGE_KEY}-corrupt-${Date.now()}`;
  try {
    localStorage.setItem(copy, raw);
    unreadable = { copy };
  } catch { unreadable = { copy: null }; }
}
function save() {
  if (unreadable && !unreadable.copy) return;
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* storage unavailable */ }
}

// ---------- Session planning ----------

// Builds the list of blocks for a session. The chosen time is study time:
// focus blocks add up to it and breaks go between them on top, so a session
// never ends on a break. With noBreaks on, the whole time is one focus block.
function buildPlan({ hours, minutes, focusLen, shortLen, longLen, longEvery, noBreaks = false }) {
  let remaining = hours * 60 + minutes;
  if (noBreaks) return remaining > 0 ? [{ type: 'focus', min: remaining }] : [];
  const blocks = [];
  let focusCount = 0;

  while (remaining > 0) {
    const focus = Math.min(focusLen, remaining);
    blocks.push({ type: 'focus', min: focus });
    focusCount++;
    remaining -= focus;
    if (remaining <= 0) break;

    const isLong = focusCount % longEvery === 0;
    blocks.push({ type: isLong ? 'long' : 'short', min: isLong ? longLen : shortLen });
  }
  return blocks;
}

const LABELS = { focus: 'Focus', short: 'Short break', long: 'Long break' };
const COLORS = { focus: '--focus', short: '--break', long: '--long' };

function fmtClock(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mmss = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return h ? `${h}:${mmss}` : mmss;
}

function fmtMinutes(min) {
  const h = Math.floor(min / 60), m = min % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

function renderPlanBar(container, blocks, currentIndex = -1, currentFraction = 0) {
  container.innerHTML = '';
  blocks.forEach((b, i) => {
    const seg = document.createElement('div');
    seg.className = `seg ${b.type}`;
    seg.style.flexGrow = b.min;
    seg.title = `${LABELS[b.type]} · ${b.min} min`;
    if (currentIndex >= 0) {
      if (i < currentIndex) seg.classList.add('past');
      if (i === currentIndex) {
        seg.classList.add('current');
        const fill = document.createElement('div');
        fill.className = 'fill';
        fill.style.width = `${currentFraction * 100}%`;
        seg.appendChild(fill);
      }
    }
    container.appendChild(seg);
  });
}

// ---------- Setup screen ----------

const settingIds = ['hours', 'minutes', 'focusLen', 'shortLen', 'longLen', 'longEvery'];

function readSettings() {
  const s = {};
  for (const id of settingIds) {
    const input = $(id);
    const v = parseInt(input.value, 10);
    const min = parseInt(input.min, 10), max = parseInt(input.max, 10);
    s[id] = Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : min;
  }
  return s;
}

function updatePreview() {
  state.settings = { ...state.settings, ...readSettings() };
  save();
  const blocks = buildPlan(state.settings);
  renderPlanBar($('planPreview'), blocks);

  const focusBlocks = blocks.filter((b) => b.type === 'focus');
  const focusMin = focusBlocks.reduce((a, b) => a + b.min, 0);
  const planMin = blocks.reduce((a, b) => a + b.min, 0);
  const total = state.settings.hours * 60 + state.settings.minutes;
  const noBreaks = state.settings.noBreaks;
  const breakText = noBreaks ? 'no breaks' : `${fmtMinutes(planMin - focusMin)} of breaks`;
  $('planSummary').textContent = total
    ? `${focusBlocks.length} focus block${focusBlocks.length === 1 ? '' : 's'} · ` +
      `${fmtMinutes(focusMin)} of focus · ${breakText}`
    : 'Choose how long you want to study.';
  // The block settings don't apply to a single focus block.
  for (const id of ['focusLen', 'shortLen', 'longLen', 'longEvery']) $(id).disabled = noBreaks;
  $('noBreaksNote').classList.toggle('hidden', !noBreaks);
  $('startBtn').disabled = !total;

  document.querySelectorAll('#presets button').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.min) === total);
  });
  renderTodayPlan(); // its highlight follows the time picked here
}

function initSetup() {
  for (const id of settingIds) {
    $(id).value = state.settings[id];
    $(id).addEventListener('input', updatePreview);
  }
  document.querySelectorAll('#presets button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const min = Number(btn.dataset.min);
      $('hours').value = Math.floor(min / 60);
      $('minutes').value = min % 60;
      updatePreview();
    });
  });
  $('noBreaks').checked = state.settings.noBreaks;
  $('noBreaks').addEventListener('change', () => {
    state.settings.noBreaks = $('noBreaks').checked;
    save();
    updatePreview();
  });
  $('autoStartFocus').checked = state.settings.autoStartFocus;
  $('autoStartFocus').addEventListener('change', () => {
    state.settings.autoStartFocus = $('autoStartFocus').checked;
    save();
  });
  $('startBtn').addEventListener('click', startSession);
  $('newBtn').addEventListener('click', () => {
    // Keep unfinished tasks for the next session.
    state.tasks = state.tasks.filter((t) => !t.done);
    save();
    show('setup');
    renderTasks();
  });
  updatePreview();
}

// ---------- Subjects ----------

const SUBJECT_COLORS = 8;
let newSubjectColor = 0;

function subjectById(id) { return state.subjects.find((s) => s.id === id) || null; }
function subjectColor(id) { const s = subjectById(id); return s ? `var(--subj-${s.color})` : 'var(--subj-none)'; }
// A deleted subject is kept (hidden, with deleted: true) so its time still shows under its name in Stats.
function subjectName(id) {
  const s = subjectById(id);
  return !s ? 'No subject' : s.deleted ? `${s.name} (deleted)` : s.name;
}

// The picked subject, if it still exists and isn't hidden.
function currentSubjectId() {
  const s = subjectById(state.settings.subjectId);
  return s && !s.hidden ? s.id : null;
}

// First colour no visible subject uses yet, so new subjects look different from the others.
function nextFreeColor() {
  const used = new Set(state.subjects.filter((s) => !s.hidden).map((s) => s.color));
  for (let i = 0; i < SUBJECT_COLORS; i++) if (!used.has(i)) return i;
  return state.subjects.length % SUBJECT_COLORS;
}

function renderSubjectPicker() {
  const el = $('subjectPicker');
  el.innerHTML = '';
  const picked = currentSubjectId();
  for (const s of state.subjects.filter((x) => !x.hidden)) {
    const chip = document.createElement('button');
    chip.className = 'chip' + (s.id === picked ? ' selected' : '');
    chip.style.setProperty('--chip-color', subjectColor(s.id));
    chip.setAttribute('aria-pressed', s.id === picked);
    chip.innerHTML = `<span class="dot" style="background:${subjectColor(s.id)}"></span>`;
    chip.append(s.name);
    chip.addEventListener('click', () => {
      state.settings.subjectId = s.id === picked ? null : s.id; // click again to clear
      state.settings.planId = null; // a new subject picks its plan automatically again
      save();
      renderSubjectPicker();
    });
    el.appendChild(chip);
  }
  const add = document.createElement('button');
  add.className = 'chip add';
  add.textContent = '+ New subject';
  add.addEventListener('click', openSubjectForm);
  el.appendChild(add);

  // Only needed until the first subject exists; the chips explain themselves after that.
  const hasSubjects = state.subjects.some((s) => !s.hidden);
  $('subjectHint').hidden = hasSubjects;
  $('subjectHint').textContent = 'Optional. Add a subject to see how much time each one gets in your stats.';
  $('subjectPicker').title = picked ? 'Click the selected subject again to study without one' : '';
  renderPlanPick(); // the plans of the subject picked here
  renderTodayPlan(); // its highlight follows the subject picked here
}

function renderSwatches() {
  const el = $('subjectSwatches');
  el.innerHTML = '';
  for (let i = 0; i < SUBJECT_COLORS; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'swatch';
    b.style.background = `var(--subj-${i})`;
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', i === newSubjectColor);
    b.setAttribute('aria-label', `Colour ${i + 1}`);
    b.addEventListener('click', () => { newSubjectColor = i; renderSwatches(); });
    el.appendChild(b);
  }
}

function openSubjectForm() {
  newSubjectColor = nextFreeColor();
  renderSwatches();
  $('subjectForm').classList.remove('hidden');
  $('subjectName').value = '';
  $('subjectName').focus();
}

function initSubjects() {
  $('subjectForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('subjectName').value.trim();
    if (!name) return $('subjectName').focus();
    // Same name as an existing subject: show it again and pick it instead of adding a duplicate.
    // A deleted subject stays deleted; the new one starts from zero.
    let s = state.subjects.find((x) => !x.deleted && x.name.toLowerCase() === name.toLowerCase());
    if (s) s.hidden = false;
    else {
      s = { id: `s${Date.now()}`, name, color: newSubjectColor, hidden: false };
      state.subjects.push(s);
    }
    state.settings.subjectId = s.id;
    state.settings.planId = null;
    save();
    $('subjectForm').classList.add('hidden');
    renderSubjectPicker();
  });
  $('subjectCancel').addEventListener('click', () => $('subjectForm').classList.add('hidden'));
  renderSubjectPicker();
}

// ---------- Tasks ----------

function addTask(text) {
  text = text.trim();
  if (!text) return;
  state.tasks.push({ id: Date.now() + Math.random(), text, done: false });
  save();
  renderTasks();
}

function bindTaskForm(formId, inputId) {
  $(formId).addEventListener('submit', (e) => {
    e.preventDefault();
    addTask($(inputId).value);
    $(inputId).value = '';
    $(inputId).focus();
  });
}

function renderTaskList(ul, { readonly = false } = {}) {
  ul.innerHTML = '';
  if (!state.tasks.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = readonly ? 'No tasks this session.' : 'No tasks yet — add what you want to work on.';
    ul.appendChild(li);
    return;
  }
  for (const task of state.tasks) {
    const li = document.createElement('li');
    li.classList.toggle('done', task.done);

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = task.done;
    cb.addEventListener('change', () => {
      task.done = cb.checked;
      if (task.topicId) setTopicDone(task.planId, task.topicId, cb.checked);
      save();
      renderTasks();
    });

    const span = document.createElement('span');
    span.textContent = task.text;

    li.append(cb, span);
    if (!readonly) {
      const del = document.createElement('button');
      del.className = 'del';
      del.title = 'Remove task';
      del.textContent = '✕';
      del.addEventListener('click', () => {
        state.tasks = state.tasks.filter((t) => t !== task);
        save();
        renderTasks();
      });
      li.appendChild(del);
    }
    ul.appendChild(li);
  }
}

function renderTasks() {
  renderTaskList($('taskListSetup'));
  renderTaskList($('taskListLive'));
  renderTaskList($('taskListDone'), { readonly: true });
  renderTopicOffer(); // a topic already in the list isn't offered again
}

// ---------- Running session ----------

let tickHandle = null;
const RING_LEN = 2 * Math.PI * 90;

const SCREENS = ['setup', 'session', 'done', 'stats', 'settings', 'planner'];
function currentScreen() { return SCREENS.find((id) => !$(id).classList.contains('hidden')); }

function show(screen) {
  for (const id of SCREENS) $(id).classList.toggle('hidden', id !== screen);
  if (screen !== 'session') {
    document.title = 'Study Timer';
    setAccent('focus');
  }
  if (screen === 'setup') { renderTodayCard(); renderSubjectPicker(); }
  if (screen === 'stats') renderStats();
  if (screen === 'settings') { renderSettings(); renderSound(); }
  if (screen === 'planner') { rebalanceAll(); renderPlanner(); }
  window.scrollTo(0, 0);
}

function setAccent(type) {
  document.documentElement.style.setProperty('--accent', `var(${COLORS[type]})`);
}

function startSession() {
  const blocks = buildPlan(state.settings);
  if (!blocks.length) return;
  const planId = currentPlanId(), plan = planById(planId);
  // planDoneAtStart: whether the plan was already done, so finishing it in this session can be celebrated.
  state.session = { blocks, index: 0, endsAt: Date.now() + blocks[0].min * 60000, pausedRemaining: null, startedAt: Date.now(), focusedMs: 0, subjectId: currentSubjectId(), planId, planDoneAtStart: plan ? planDone(plan) : null };
  save();
  requestNotificationPermission();
  unlockAudio();
  runSession();
}

function runSession() {
  show('session');
  clearInterval(tickHandle);
  tickHandle = setInterval(tick, 250);
  tick();
}

// The timer stopped at time `at` (paused, or frozen because the app wasn't running). Notes what was
// studied in this block up to then, so it is credited to that day even if the session goes on days later.
function markPaused(at) {
  const s = state.session;
  s.pausedAt = at;
  if (s.blocks[s.index].type !== 'focus') return;
  const ms = elapsedInBlock() - (s.stretches || []).reduce((a, [, n]) => a + n, 0);
  if (ms > 0) (s.stretches ??= []).push([at, ms]);
}

// Adds the time spent in the current block to the session's focus total, if it is a focus block.
// It goes to the days it was studied on: the stretches before each pause, and the rest up to the moment
// the clock stopped (the block's end, a pause, or now).
function creditFocus(elapsedMs) {
  const s = state.session;
  if (s.blocks[s.index].type !== 'focus') return;
  const stretches = s.stretches || [];
  delete s.stretches;
  if (elapsedMs <= 0) return;
  s.focusedMs = (s.focusedMs || 0) + elapsedMs;
  let left = elapsedMs;
  for (const [end, ms] of stretches) {
    creditUpTo(end, Math.min(ms, left));
    left -= Math.min(ms, left);
  }
  // Sessions saved by older versions have no pausedAt, so a paused one counts as of now.
  creditUpTo(s.pausedRemaining != null ? s.pausedAt ?? Date.now() : Math.min(s.endsAt, Date.now()), left);
}

// Credits `ms` of focus that ended at time `end`, splitting it at midnight.
function creditUpTo(end, ms) {
  if (ms <= 0) return;
  const s = state.session;
  s.lastStudied = Math.max(s.lastStudied || 0, end);
  while (ms > 0) {
    const d = new Date(end - 1); // ending at exactly midnight belongs to the day before
    const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const part = Math.min(ms, end - midnight);
    creditDay(dayKey(d), part);
    ms -= part;
    end = midnight;
  }
}

function creditDay(k, elapsedMs) {
  const s = state.session;
  const day = (state.history[k] ??= {});
  const sid = s.subjectId || 'none';
  day[sid] = (day[sid] || 0) + elapsedMs;
  if (s.planId) { // the session counts toward a plan in the Planner
    const planDay = (state.planHistory[k] ??= {});
    planDay[s.planId] = (planDay[s.planId] || 0) + elapsedMs;
  }
}

function elapsedInBlock() {
  return state.session.blocks[state.session.index].min * 60000 - currentRemaining();
}

function currentRemaining() {
  const s = state.session;
  return s.pausedRemaining != null ? s.pausedRemaining : s.endsAt - Date.now();
}

// When the session will end if it runs on from now: this block's time left plus every later block.
// While paused or waiting for "I'm back" the clock isn't running, so the end keeps moving later.
function sessionFinish(s, now) {
  const remaining = s.pausedRemaining != null ? s.pausedRemaining : s.endsAt - now;
  const leftMs = Math.max(0, remaining) + s.blocks.slice(s.index + 1).reduce((a, b) => a + b.min * 60000, 0);
  return { leftMs, endsAt: now + leftMs, stopped: s.pausedRemaining != null };
}

// A clock time like "14:32" (24-hour, rounded to the nearest minute).
function fmtTimeOfDay(ms) {
  const d = new Date(Math.round(ms / 60000) * 60000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function tick() {
  const s = state.session;
  if (!s) return;

  // A running timer that wasn't looked at for over a minute means the laptop slept: stop the clock where
  // the app was last running, so the time asleep isn't counted as study.
  freezeStaleSession(60000);

  // Catch up on any blocks that finished since the last tick.
  let advanced = false;
  while (s.pausedRemaining == null && Date.now() >= s.endsAt) {
    if (s.index >= s.blocks.length - 1) return finishSession();
    creditFocus(s.blocks[s.index].min * 60000);
    s.index++;
    advanced = true;
    const next = s.blocks[s.index];
    if (next.type === 'focus' && !state.settings.autoStartFocus) {
      // Break's over: hold the focus block until "I'm back", so it doesn't run while you're away.
      s.waiting = true;
      s.pausedRemaining = next.min * 60000;
      break;
    }
    s.endsAt += next.min * 60000;
  }
  if (advanced) {
    save();
    announce(s.blocks[s.index]);
  }
  // Remember the app was still running, so a session can be frozen at this point if it quits unexpectedly.
  if (Date.now() - (s.lastSeen || 0) > 5000) {
    s.lastSeen = Date.now();
    save();
  }

  const block = s.blocks[s.index];
  const totalMs = block.min * 60000;
  const remaining = currentRemaining();
  const fraction = 1 - remaining / totalMs;

  setAccent(block.type);
  $('phaseLabel').textContent = s.waiting ? 'Break’s over'
    : s.pausedRemaining != null ? `${LABELS[block.type]} · paused` : LABELS[block.type];
  $('timeLeft').textContent = fmtClock(remaining);
  $('ringProgress').style.strokeDasharray = RING_LEN;
  $('ringProgress').style.strokeDashoffset = RING_LEN * fraction;

  const focusIdx = s.blocks.slice(0, s.index + 1).filter((b) => b.type === 'focus').length;
  const focusTotal = s.blocks.filter((b) => b.type === 'focus').length;
  $('blockCount').textContent = s.waiting ? `Block ${focusIdx} of ${focusTotal} starts when you’re back`
    : block.type === 'focus' ? `Block ${focusIdx} of ${focusTotal}`
    : `Next: block ${focusIdx + 1} of ${focusTotal}`;

  const pill = $('subjectPill');
  pill.hidden = !s.subjectId;
  const pillKey = `${s.subjectId}|${s.planId || ''}`;
  if (s.subjectId && pill.dataset.id !== pillKey) {
    pill.dataset.id = pillKey;
    pill.innerHTML = `<span class="dot" style="background:${subjectColor(s.subjectId)}"></span>`;
    const plan = s.planId && planById(s.planId);
    pill.append(subjectName(s.subjectId) + (plan ? ` · ${plan.name}` : '')); // the plan this session counts toward
  }

  const finish = sessionFinish(s, Date.now());
  $('totalLeft').textContent = `${fmtClock(finish.leftMs)} left in the session · ends at ${fmtTimeOfDay(finish.endsAt)}`
    + (finish.stopped ? ' if you resume now' : '');

  renderPlanBar($('planLive'), s.blocks, s.index, fraction);
  $('pauseBtn').textContent = s.waiting ? 'I’m back' : s.pausedRemaining != null ? 'Resume' : 'Pause';
  document.body.classList.toggle('paused', s.pausedRemaining != null && !s.waiting);
  document.title = s.waiting ? 'Break’s over · Study Timer' : `${fmtClock(remaining)} · ${LABELS[block.type]}`;

  publishTimer({
    type: block.type,
    // Shorter wording so it fits the small window
    label: block.type === 'short' ? 'Break' : LABELS[block.type],
    blockText: block.type !== 'focus' ? ''
      : s.subjectId ? `${subjectName(s.subjectId)} · ${focusIdx}/${focusTotal}`
      : $('blockCount').textContent,
    endsAt: s.endsAt,
    pausedRemaining: s.pausedRemaining,
    waiting: !!s.waiting,
    totalMs,
  });
}

// Sends the timer to the desktop app (for the mini timer) whenever it changes.
let lastPublished = '';
function publishTimer(snapshot) {
  if (!window.desktop) return;
  const json = JSON.stringify(snapshot);
  if (json === lastPublished) return;
  lastPublished = json;
  window.desktop.updateTimer(snapshot);
}

// Also "I'm back" when a focus block is waiting after a break.
function togglePause() {
  const s = state.session;
  if (s.pausedRemaining != null) {
    s.endsAt = Date.now() + s.pausedRemaining;
    s.pausedRemaining = null;
    s.waiting = false;
  } else {
    s.pausedRemaining = s.endsAt - Date.now();
    markPaused(Date.now());
  }
  s.lastSeen = Date.now(); // you're here: what came before isn't a gap in the running time
  save();
  tick();
}

function skipBlock() {
  const s = state.session;
  if (s.index >= s.blocks.length - 1) return finishSession(true);
  creditFocus(elapsedInBlock());
  s.index++;
  const ms = s.blocks[s.index].min * 60000;
  // Skipping a focus block that was waiting means you're here: start the next block right away.
  if (s.pausedRemaining != null && !s.waiting) s.pausedRemaining = ms;
  else { s.pausedRemaining = null; s.endsAt = Date.now() + ms; }
  s.waiting = false;
  s.lastSeen = Date.now(); // as in togglePause: the new block must not be frozen for a gap before it
  save();
  announce(s.blocks[s.index]);
  tick();
}

// Start time and length of a completed session, for "Early bird", "Night owl" and "Deep focus".
function recordSession(s) {
  const r = state.records;
  const h = new Date(s.startedAt).getHours();
  if (h >= 4 && h < 8) r.earlyStarts++;
  if (h >= 22 || h < 4) r.lateStarts++;
  r.longestSessionMs = Math.max(r.longestSessionMs, s.focusedMs);
}

function finishSession(early = false) {
  clearInterval(tickHandle);
  const s = state.session;
  const done = state.tasks.filter((t) => t.done).length;
  creditFocus(early ? elapsedInBlock() : s.blocks[s.index].min * 60000);
  // A plan this session pushed over its hours gets a line of its own on the done screen.
  const plan = planById(s.planId), finishedPlan = plan && s.planDoneAtStart === false && planDone(plan) ? plan : null;
  $('donePlan').hidden = !finishedPlan;
  $('donePlan').textContent = finishedPlan ? `🎉 You finished “${finishedPlan.name}”` : '';
  const studied = Math.round(s.focusedMs / 60000);
  $('doneSummary').textContent =
    `${early ? 'Session ended early. ' : ''}You completed ${fmtMinutes(studied)} of focus` +
    (state.tasks.length ? ` and ${done} of ${state.tasks.length} task${state.tasks.length === 1 ? '' : 's'}.` : '.');
  if (s.focusedMs > 0) {
    state.sessionCount++;
    state.sessionLog.push(dayKey(new Date((s.lastStudied ?? Date.now()) - 1))); // the day you last studied in it
    recordSession(s);
  }
  // Each finished task counts once, even if it is unticked and ticked again before "New session".
  for (const t of state.tasks) {
    if (t.done && !t.counted) { t.counted = true; state.records.tasksDone++; }
  }
  state.session = null;
  save();
  publishTimer(null);
  const { cur } = streaks();
  $('doneStreak').textContent =
    `Today: ${fmtMinutes(Math.round(minutesOn(new Date())))} · ` +
    (cur ? `🔥 ${cur}-day streak` : `Study ${STREAK_MIN} min in a day to start a streak`);
  if (!early) {
    chime('done');
    notify('Session complete', 'Great work! Time to rest.');
  }
  const unlocked = checkAchievements();
  const list = $('doneAchievements');
  list.innerHTML = '';
  for (const a of unlocked) {
    const li = document.createElement('li');
    li.textContent = `${a.emoji} Achievement unlocked: ${a.name}!`;
    list.appendChild(li);
  }
  list.hidden = !unlocked.length;
  if (unlocked.length) {
    notify(unlocked.length === 1 ? 'Achievement unlocked 🏅' : `${unlocked.length} achievements unlocked 🏅`,
      unlocked.map((a) => a.name).join(', '));
  }
  document.body.classList.remove('paused');
  renderTasks();
  show('done');
}

function initSession() {
  $('pauseBtn').addEventListener('click', togglePause);
  $('skipBtn').addEventListener('click', skipBlock);
  // A button clicked with the mouse (detail > 0) gives the focus back, so Space keeps meaning pause.
  // In the capture phase, before the button opens a popup, which would return the focus to it on closing.
  $('session').addEventListener('click', (e) => { if (e.detail) e.target.closest('button')?.blur(); }, true);

  // Mini timer: only available in the desktop app, not in a plain browser.
  if (window.desktop) {
    $('miniBtn').addEventListener('click', () => window.desktop.toggleMini());
    window.desktop.onCommand((cmd) => {
      if (!state.session) return;
      if (cmd === 'pause') togglePause();
      if (cmd === 'skip') skipBlock();
      if (cmd === 'confirm-close') confirmClose();
    });
    // Full screen and Do not disturb: also desktop only. The app leaves full screen when the session ends.
    $('fullscreenBtn').addEventListener('click', () => window.desktop.toggleFullScreen());
    window.desktop.onFullScreen((on) => {
      document.body.classList.toggle('fullscreen', on);
      $('fullscreenBtn').textContent = on ? '✕ Exit full screen' : '⛶ Full screen';
    });
    $('dndBtn').addEventListener('click', () => window.desktop.openDndSettings());
  } else {
    for (const id of ['miniBtn', 'miniHint', 'fullscreenBtn', 'dndBtn', 'dndHint']) $(id).hidden = true;
  }
  $('endBtn').addEventListener('click', async () => {
    const end = await askConfirm({
      title: 'End this session now?',
      text: 'The time you have focused so far is saved.',
      yes: 'End session',
      no: 'Keep studying',
    });
    if (end && state.session) finishSession(true);
  });
  document.addEventListener('keydown', (e) => {
    // Space on a button, field or open popup belongs to that, not to the timer.
    if (e.code === 'Space' && state.session
      && !e.target.closest?.('button, input, select, textarea, summary, a[href], [role="button"]')
      && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      if (!e.repeat) togglePause();
    }
    // Esc leaves full screen, unless it is closing one of the app's popups.
    if (e.key === 'Escape' && document.body.classList.contains('fullscreen') && !$('confirmDialog').open) {
      window.desktop.exitFullScreen();
    }
  });
}

// The app's own yes/no popup. Resolves true for "yes"; Esc or "no" resolve false.
function askConfirm({ title, text, yes, no }) {
  const dlg = $('confirmDialog');
  if (dlg.open) return Promise.resolve(false);
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  $('confirmYes').textContent = yes;
  $('confirmNo').textContent = no;
  return new Promise((resolve) => {
    const done = (answer) => {
      $('confirmYes').onclick = $('confirmNo').onclick = dlg.onclose = null;
      if (dlg.open) dlg.close();
      resolve(answer);
    };
    $('confirmYes').onclick = () => done(true);
    $('confirmNo').onclick = () => done(false);
    dlg.onclose = () => done(false); // Esc
    dlg.showModal();
  });
}

// Closes a popup when you click outside it. A click on the backdrop lands on the <dialog> itself,
// so it only closes when the click is outside the box. The press must start there too, so dragging
// a text selection out of the popup doesn't close it.
function closeOnBackdropClick(dlg) {
  let pressedOnBackdrop = false;
  dlg.addEventListener('mousedown', (e) => { pressedOnBackdrop = e.target === dlg; });
  dlg.addEventListener('click', (e) => {
    if (e.target !== dlg || !pressedOnBackdrop) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
  });
  // Keys pressed in the popup (Space on a button, Esc) shouldn't also pause the session or leave full screen.
  dlg.addEventListener('keydown', (e) => e.stopPropagation());
}

// Text typed by the user, made safe to put inside HTML.
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Closing the window during a session (asked by the desktop app).
async function confirmClose() {
  const end = await askConfirm({
    title: 'A study session is running',
    text: 'Closing the app ends the session. The time you have focused so far is saved.',
    yes: 'End session and close',
    no: 'Keep studying',
  });
  if (end && state.session) finishSession(true);
  window.desktop.answerClose(end);
}

// ---------- Sound & notifications ----------

let audioCtx = null;
function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    audioCtx.resume();
  } catch { audioCtx = null; }
}

// Synthesized chimes, so no sound files are needed. Each one rises for focus, falls for a break
// and plays a longer phrase when the session is done. A note is one oscillator per voice
// (freq × mult, peak gain), with `step` seconds between notes, an `attack` and a fade out by `decay`.
const CHIMES = {
  bells: {
    name: 'Bells',
    notes: { focus: [523, 659, 784], break: [784, 659, 523], done: [523, 659, 784, 1047] },
    voices: [{ type: 'sine', mult: 1, gain: 0.3 }],
    step: 0.18, attack: 0.02, decay: 0.5,
  },
  soft: {
    name: 'Soft',
    notes: { focus: [262, 330, 392], break: [392, 330, 262], done: [262, 330, 392, 523] },
    voices: [{ type: 'triangle', mult: 1, gain: 0.25 }, { type: 'sine', mult: 2, gain: 0.05 }],
    step: 0.3, attack: 0.12, decay: 1.1,
  },
  digital: {
    name: 'Digital',
    notes: { focus: [880, 1320], break: [1320, 880], done: [880, 880, 1320, 1320, 1760] },
    voices: [{ type: 'square', mult: 1, gain: 0.07 }], // square waves sound much louder than sines
    step: 0.13, attack: 0.005, decay: 0.09,
  },
  marimba: {
    name: 'Marimba',
    notes: { focus: [392, 494, 587, 784], break: [784, 587, 494, 392], done: [392, 494, 587, 784, 587, 784] },
    // A quiet overtone four times higher gives the woody "tok" of a marimba bar.
    voices: [{ type: 'sine', mult: 1, gain: 0.32 }, { type: 'sine', mult: 4, gain: 0.06, decay: 0.08 }],
    step: 0.13, attack: 0.005, decay: 0.4,
  },
};

// Plays kind ('focus' | 'break' | 'done') with the chosen chime, unless sound is muted.
function chime(kind, chimeKey = state.settings.sound.chime) {
  const { volume, muted } = state.settings.sound;
  if (!audioCtx || muted || volume <= 0) return;
  const c = CHIMES[chimeKey] || CHIMES.bells;
  const level = volume / 0.7; // the default 70% plays each chime at its designed loudness
  c.notes[kind].forEach((freq, i) => {
    const t = audioCtx.currentTime + i * c.step;
    for (const v of c.voices) {
      const decay = v.decay ?? c.decay;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = v.type;
      osc.frequency.value = freq * v.mult;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, v.gain * level), t + c.attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + decay);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t);
      osc.stop(t + decay + 0.05);
    }
  });
}

// Sound card on the Settings screen, plus the quick mute button on the timer screen.
function setMuted(muted) {
  state.settings.sound.muted = muted;
  save();
  renderSound();
}

function renderSound() {
  const { chime: picked, volume, muted } = state.settings.sound;
  const btn = $('muteBtn');
  btn.textContent = muted ? '🔕' : '🔔';
  btn.title = muted ? 'Sound is off. Click to turn chimes back on' : 'Mute chimes (library mode)';
  btn.setAttribute('aria-pressed', muted);
  $('soundMuted').checked = muted;
  $('soundVolume').value = Math.round(volume * 100);
  $('soundVolumeText').textContent = `${Math.round(volume * 100)}%`;
  document.querySelectorAll('#chimeList input').forEach((r) => { r.checked = r.value === picked; });
  document.querySelectorAll('#chimeList .play').forEach((b) => {
    b.disabled = muted;
    b.title = muted ? 'Sound is muted' : 'Play a preview';
  });
}

function initSound() {
  const list = $('chimeList');
  for (const [key, c] of Object.entries(CHIMES)) {
    const li = document.createElement('li');
    const label = document.createElement('label');
    label.className = 'check';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'chime';
    radio.value = key;
    radio.addEventListener('change', () => {
      state.settings.sound.chime = key;
      save();
      unlockAudio();
      chime('focus', key);
    });
    label.append(radio, c.name);
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'play';
    play.textContent = '▶ Play';
    play.setAttribute('aria-label', `Play ${c.name}`);
    play.addEventListener('click', () => { unlockAudio(); chime('focus', key); });
    li.append(label, play);
    list.appendChild(li);
  }
  $('soundVolume').addEventListener('input', () => {
    state.settings.sound.volume = parseInt($('soundVolume').value, 10) / 100;
    $('soundVolumeText').textContent = `${$('soundVolume').value}%`;
    save();
  });
  // Preview once the slider is let go, so dragging it doesn't play a burst of chimes.
  $('soundVolume').addEventListener('change', () => { unlockAudio(); chime('focus'); });
  $('soundMuted').addEventListener('change', () => setMuted($('soundMuted').checked));
  $('muteBtn').addEventListener('click', () => setMuted(!state.settings.sound.muted));
  renderSound();
}

function requestNotificationPermission() {
  if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
}

// true if the notification went out.
function notify(title, body) {
  if ('Notification' in window && Notification.permission === 'granted') {
    try { new Notification(title, { body, silent: true }); return true; } catch { /* not supported */ }
  }
  return false;
}

function announce(block) {
  chime(block.type === 'focus' ? 'focus' : 'break');
  if (block.type === 'focus' && state.session?.waiting) notify('Break’s over', 'Click “I’m back” when you’re ready to focus.');
  else if (block.type === 'focus') notify('Back to focus', `${block.min} minutes of study. You've got this.`);
  else notify(`${LABELS[block.type]} time`, `Take ${block.min} minutes to rest.`);
}

// ---------- Progress & stats ----------

const STREAK_MIN = 10; // minutes of focus needed for a day to count toward the streak
const LEVEL_TITLES = [
  'Beginner', 'Apprentice', 'Learner', 'Student', 'Scholar', 'Expert', 'Master', 'Sage', 'Legend', 'Grandmaster',
  'Virtuoso', 'Luminary', 'Oracle', 'Titan', 'Mythic', 'Ascendant', 'Immortal', 'Celestial', 'Eternal', 'Transcendent',
];
// Every 4 levels the level badge changes colour (see --tier-* in styles.css); Diamond is the last one.
const LEVEL_TIERS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'];
const pad = (n) => String(n).padStart(2, '0');

function dayKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
function addDays(d, n) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; }
function startOfWeek(d) { return addDays(d, -((d.getDay() + 6) % 7)); } // weeks start on Monday
function dayMs(k) { return Object.values(state.history[k] || {}).reduce((a, b) => a + b, 0); }
function minutesOn(d) { return dayMs(dayKey(d)) / 60000; }

function minutesBetween(start, end) { // inclusive
  let total = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) total += minutesOn(d);
  return total;
}

function fmtDuration(min) { return fmtMinutes(Math.round(min)); }
// Compact form for the big stat numbers: "3h 54m".
function fmtShort(min) {
  min = Math.round(min);
  const h = Math.floor(min / 60), m = min % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}
const LOCALE = 'en-GB';
function fmtDay(d) { return d.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' }); }

function streaks() {
  const today = new Date();
  // Today only breaks the streak once it's over, so count back from yesterday until you study.
  let d = minutesOn(today) >= STREAK_MIN ? today : addDays(today, -1);
  let cur = 0;
  while (minutesOn(d) >= STREAK_MIN) { cur++; d = addDays(d, -1); }

  return { cur, best: Math.max(longestRun(STREAK_MIN * 60000), cur), studiedToday: minutesOn(today) >= STREAK_MIN };
}

// Most days in a row with at least minMs of focus each.
function longestRun(minMs) {
  let best = 0, run = 0, prev = null;
  for (const k of Object.keys(state.history).sort()) {
    if (dayMs(k) < minMs) continue;
    run = prev && dayKey(addDays(prev, 1)) === k ? run + 1 : 1;
    best = Math.max(best, run);
    prev = parseKey(k);
  }
  return best;
}

// Level L is reached after L·(L−1) hours: 2 h, 6 h, 12 h, 20 h, 30 h…
function levelInfo(totalMin) {
  const hours = totalMin / 60;
  let level = 1;
  while (hours >= (level + 1) * level) level++;
  const from = level * (level - 1) * 60, to = (level + 1) * level * 60;
  return {
    level,
    title: LEVEL_TITLES[Math.min(level - 1, LEVEL_TITLES.length - 1)],
    tier: LEVEL_TIERS[Math.min(Math.floor((level - 1) / 4), LEVEL_TIERS.length - 1)],
    fraction: (totalMin - from) / (to - from),
    toNext: to - totalMin,
  };
}

// One row per level for the "All levels" popup. status is 'reached', 'current', 'next' or 'locked';
// toGo (minutes) is only set on the next level. Past level 20 every row is 'reached'.
function levelTable(totalMin) {
  const cur = levelInfo(totalMin).level;
  return LEVEL_TITLES.map((title, i) => {
    const level = i + 1, hours = level * (level - 1);
    const status = level < cur ? 'reached' : level === cur ? 'current' : level === cur + 1 ? 'next' : 'locked';
    const row = { level, title, tier: LEVEL_TIERS[Math.floor(i / 4)], hours, status };
    if (status === 'next') row.toGo = hours * 60 - totalMin;
    return row;
  });
}

function totalMinutes() { return Object.keys(state.history).reduce((a, k) => a + dayMs(k), 0) / 60000; }

function renderTodayCard() {
  const goal = state.settings.dailyGoal;
  const today = minutesOn(new Date());
  const { cur, studiedToday } = streaks();
  $('streakNum').textContent = cur;
  $('todayText').textContent = `${fmtDuration(today)} / ${fmtDuration(goal)}`;
  $('todayMeter').style.width = `${Math.min(100, (today / goal) * 100)}%`;
  $('todayCard').classList.toggle('cold', !studiedToday);
  $('streakHint').textContent = today >= goal
    ? 'Daily goal reached. Great work!'
    : studiedToday
      ? `${fmtDuration(goal - today)} to reach today's goal.`
      : cur
        ? `Study ${STREAK_MIN} min today to keep your ${cur}-day streak alive.`
        : `Study ${STREAK_MIN} min today to start a streak.`;
}

function renderStats() {
  const today = new Date();
  const weekStart = startOfWeek(today);
  const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
  const goal = state.settings.dailyGoal;

  const todayMin = minutesOn(today);
  const weekMin = minutesBetween(weekStart, today);
  const monthMin = minutesBetween(monthStart, today);
  const total = totalMinutes();
  // Same span of last week (Monday up to the same weekday), so the comparison is fair.
  const lastWeekMin = minutesBetween(addDays(weekStart, -7), addDays(today, -7));
  const daysIntoMonth = today.getDate();

  $('statToday').textContent = fmtShort(todayMin);
  $('statTodaySub').textContent = `${Math.round((todayMin / goal) * 100)}% of daily goal`;
  $('statWeek').textContent = fmtShort(weekMin);
  const diff = weekMin - lastWeekMin;
  $('statWeekSub').textContent = Math.abs(diff) < 1
    ? 'Same as this point last week'
    : `${diff > 0 ? '▲' : '▼'} ${fmtDuration(Math.abs(diff))} vs this point last week`;
  $('statWeekSub').className = 'tile-sub ' + (diff >= 1 ? 'up' : diff <= -1 ? 'down' : '');
  $('statMonth').textContent = fmtShort(monthMin);
  $('statMonthSub').textContent = `${fmtDuration(monthMin / daysIntoMonth)} a day on average`;
  $('statTotal').textContent = fmtShort(total);
  $('statTotalSub').textContent = `${state.sessionCount} session${state.sessionCount === 1 ? '' : 's'}`;

  const { cur, best, studiedToday } = streaks();
  $('streakCur').textContent = cur;
  $('streakBest').textContent = `Best: ${best} day${best === 1 ? '' : 's'}`;
  $('streakCard').classList.toggle('cold', !studiedToday);
  $('motivation').textContent =
    !total ? 'Your first session is the hardest one. Start with just 25 minutes.'
    : diff >= 1 ? `You're ${fmtDuration(diff)} ahead of last week. Keep it going!`
    : !studiedToday && cur ? `Don't break the chain: ${STREAK_MIN} minutes today keeps your streak alive.`
    : diff <= -1 ? `${fmtDuration(-diff)} behind last week. One more session closes the gap.`
    : 'Consistency beats intensity. A little every day adds up.';

  const lvl = levelInfo(total);
  $('levelName').textContent = `Level ${lvl.level} · ${lvl.title}`;
  $('levelTier').textContent = lvl.tier;
  $('levelCard').dataset.tier = lvl.tier.toLowerCase();
  $('levelMeter').style.width = `${lvl.fraction * 100}%`;
  $('levelNext').textContent = `${fmtDuration(lvl.toNext)} of study to reach level ${lvl.level + 1}`;

  renderBars(today, goal);
  renderHeatmap(today, goal);
  renderSubjectStats(today);
  renderAchievements();
  renderShareCard();

  let bestDay = null;
  for (const k of Object.keys(state.history)) if (!bestDay || dayMs(k) > bestDay[1]) bestDay = [k, dayMs(k)];
  $('recordDay').textContent = bestDay ? `${fmtDuration(bestDay[1] / 60000)} on ${fmtDay(parseKey(bestDay[0]))}` : '—';
}

// Last 14 days, one bar per day, with the daily goal as a reference line.
function renderBars(today, goal) {
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i - 13));
  const values = days.map(minutesOn);
  const max = Math.max(goal, ...values) * 1.1;
  const el = $('bars');
  el.innerHTML = '';
  days.forEach((d, i) => {
    const col = document.createElement('div');
    col.className = 'bar-col';
    col.dataset.tip = `${fmtDay(d)} · ${fmtDuration(values[i])}`;
    const bar = document.createElement('div');
    bar.className = 'bar' + (values[i] >= goal ? ' met' : '');
    bar.style.height = values[i] ? `max(3px, ${(values[i] / max) * 100}%)` : '0';
    const label = document.createElement('span');
    label.className = 'bar-label';
    label.textContent = i === 13 ? 'Today' : d.toLocaleDateString(LOCALE, { weekday: 'narrow' });
    col.append(bar, label);
    el.appendChild(col);
  });
  const line = document.createElement('div');
  line.className = 'goal-line';
  line.style.bottom = `${(goal / max) * 140 + 20}px`; // plot is 140px tall above a 20px label row
  line.innerHTML = `<span>Goal ${fmtDuration(goal)}</span>`;
  el.appendChild(line);
}

// Calendar of the last 20 weeks; darker means closer to (or past) the daily goal.
function renderHeatmap(today, goal) {
  const el = $('heatmap');
  el.innerHTML = '';
  const start = addDays(startOfWeek(today), -19 * 7);
  for (let w = 0; w < 20; w++) {
    const col = document.createElement('div');
    col.className = 'heat-col';
    for (let dow = 0; dow < 7; dow++) {
      const d = addDays(start, w * 7 + dow);
      const cell = document.createElement('div');
      if (d > today) {
        cell.className = 'heat-cell future';
      } else {
        const min = minutesOn(d);
        const lvl = min <= 0 ? 0 : min < goal / 3 ? 1 : min < (goal * 2) / 3 ? 2 : min < goal ? 3 : 4;
        cell.className = `heat-cell l${lvl}`;
        cell.dataset.tip = `${fmtDay(d)} · ${fmtDuration(min)}`;
      }
      col.appendChild(cell);
    }
    el.appendChild(col);
  }
}

let subjectPeriod = 'week';

// Focused time per subject between two days (inclusive), or over all time.
function subjectTotals(start, end) {
  const from = start ? dayKey(start) : '', to = end ? dayKey(end) : '9999';
  const totals = {};
  for (const [k, day] of Object.entries(state.history)) {
    if (k < from || k > to) continue;
    for (const [sid, ms] of Object.entries(day)) totals[sid] = (totals[sid] || 0) + ms;
  }
  return totals;
}

// One row per subject: visible subjects always (0 shows the one you're skipping),
// hidden ones and "No subject" only when they have time in the period.
function renderSubjectStats(today) {
  const start = subjectPeriod === 'week' ? startOfWeek(today)
    : subjectPeriod === 'month' ? new Date(today.getFullYear(), today.getMonth(), 1) : null;
  const totals = subjectTotals(start, start && today);
  const rows = state.subjects
    .filter((s) => !s.hidden || totals[s.id] > 0)
    .map((s) => ({ id: s.id, ms: totals[s.id] || 0 }));
  if (totals.none > 0) rows.push({ id: null, ms: totals.none });
  rows.sort((a, b) => b.ms - a.ms);

  const sum = rows.reduce((a, r) => a + r.ms, 0);
  const max = Math.max(1, ...rows.map((r) => r.ms));
  const el = $('subjectBars');
  el.innerHTML = '';
  if (!rows.length || (!sum && !state.subjects.length)) {
    el.innerHTML = '<div class="empty">Add subjects on the start screen to see where your time goes.</div>';
    return;
  }
  const period = { week: 'this week', month: 'this month', all: 'in total' }[subjectPeriod];
  for (const r of rows) {
    const min = r.ms / 60000;
    const pct = sum ? Math.round((r.ms / sum) * 100) : 0;
    const name = document.createElement('div');
    name.className = 'name';
    name.innerHTML = `<span class="dot" style="background:${subjectColor(r.id)}"></span>`;
    name.append(subjectName(r.id));
    const track = document.createElement('div');
    track.className = 'track';
    track.dataset.tip = `${subjectName(r.id)} · ${fmtDuration(min)} ${period}`;
    track.innerHTML = r.ms ? `<div class="fill" style="width:${(r.ms / max) * 100}%;background:${subjectColor(r.id)}"></div>` : '';
    const value = document.createElement('div');
    value.className = 'value';
    value.textContent = r.ms ? `${fmtShort(min)} · ${pct}%` : '0m';
    el.append(name, track, value);
  }
}

// Rename, recolour (click the dot to cycle) or hide subjects. Hiding keeps past time in stats.
function renderSubjectEdit() {
  const ul = $('subjectEditList');
  ul.innerHTML = '';
  const subjects = state.subjects.filter((s) => !s.deleted);
  if (!subjects.length) {
    ul.innerHTML = '<li class="empty">No subjects yet. Add one below.</li>';
    return;
  }
  for (const s of subjects) {
    const li = document.createElement('li');
    li.classList.toggle('is-hidden', s.hidden);
    const color = document.createElement('button');
    color.className = 'swatch';
    color.style.background = `var(--subj-${s.color})`;
    color.title = 'Change colour';
    color.setAttribute('aria-label', `Change colour of ${s.name}`);
    color.addEventListener('click', () => {
      s.color = (s.color + 1) % SUBJECT_COLORS;
      save();
      renderSubjectEdit();
    });
    const name = document.createElement('input');
    name.value = s.name;
    name.maxLength = 30;
    name.setAttribute('aria-label', 'Subject name');
    name.addEventListener('change', () => {
      const v = name.value.trim();
      if (v) s.name = v; else name.value = s.name;
      save();
    });
    const hide = document.createElement('button');
    hide.textContent = s.hidden ? 'Show' : 'Hide';
    hide.title = s.hidden ? 'Show it on the start screen again' : 'Remove it from the start screen (its time stays in your stats)';
    hide.addEventListener('click', () => {
      s.hidden = !s.hidden;
      if (s.hidden && state.settings.subjectId === s.id) state.settings.subjectId = null;
      save();
      renderSubjectEdit();
    });
    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = 'Delete';
    del.title = 'Delete it for good (its time stays in your stats, marked as deleted)';
    del.addEventListener('click', () => deleteSubject(s));
    li.append(color, name, hide, del);
    ul.appendChild(li);
  }
}

// Deletes a subject from the start screen, Settings and the planner. Its time stays recorded under it, so
// totals, streak and badges don't change and 📊 Stats shows it as "Name (deleted)". Its plans are deleted.
async function deleteSubject(s) {
  const plans = state.plans.filter((p) => p.subjectId === s.id);
  const ok = await askConfirm({
    title: `Delete “${s.name}”?`,
    text: 'The subject is removed from the start screen, Settings and the planner. The time you studied for it ' +
      `still counts in your totals and shows in 📊 Stats as “${s.name} (deleted)”. ` +
      (plans.length ? `Its plan${plans.length === 1 ? '' : 's'} (${plans.map((p) => `“${p.name}”`).join(', ')}) ` +
        `${plans.length === 1 ? 'is' : 'are'} deleted too. ` : '') +
      'This can’t be undone.',
    yes: 'Delete subject',
    no: 'Cancel',
  });
  if (!ok) return;
  s.hidden = true; // everything that skips hidden subjects now skips it too
  s.deleted = true;
  for (const p of plans) removePlan(p.id);
  if (state.settings.subjectId === s.id) state.settings.subjectId = null;
  if (state.session?.subjectId === s.id) state.session.subjectId = null; // the rest of this session counts as "No subject"
  save();
  renderSubjectEdit();
  renderSubjectPicker();
}

// ---------- Achievements ----------

// Each badge unlocks once its metric (see achievementMetrics) reaches the goal.
const ACHIEVEMENTS = [
  ...[1, 10, 25, 50, 100, 250, 500, 1000].map((n) => ({
    id: `hours${n}`, emoji: '⏳', metric: 'hours', goal: n, unit: 'h',
    name: n === 1 ? '1 hour' : `${n} hours`, tip: `Focus for ${n} hour${n === 1 ? '' : 's'} in total`,
  })),
  ...[3, 7, 14, 30, 60, 100].map((n) => ({
    id: `streak${n}`, emoji: '🔥', metric: 'streak', goal: n, unit: 'days',
    name: `${n}-day streak`, tip: `Study at least ${STREAK_MIN} min a day for ${n} days in a row`,
  })),
  ...[1, 10, 50, 100, 250].map((n) => ({
    id: `sessions${n}`, emoji: '✅', metric: 'sessions', goal: n, unit: n === 1 ? 'session' : 'sessions',
    name: n === 1 ? 'First session' : `${n} sessions`, tip: n === 1 ? 'Complete your first session' : `Complete ${n} sessions`,
  })),
  { id: 'week5', emoji: '📅', metric: 'bestWeek', goal: 5, unit: 'sessions',
    name: 'Busy week', tip: 'Complete 5 sessions in one week (Monday to Sunday)' },
  { id: 'week10', emoji: '📅', metric: 'bestWeek', goal: 10, unit: 'sessions',
    name: 'Super busy week', tip: 'Complete 10 sessions in one week (Monday to Sunday)' },
  { id: 'goal7', emoji: '🎯', metric: 'goalDays', goal: 7, unit: 'days',
    name: 'Goal getter', tip: 'Reach your daily goal on 7 different days' },
  { id: 'goal30', emoji: '🎯', metric: 'goalDays', goal: 30, unit: 'days',
    name: 'Goal crusher', tip: 'Reach your daily goal on 30 different days' },
  { id: 'perfectWeek', emoji: '🗓️', metric: 'goalRun', goal: 7, unit: 'days',
    name: 'Perfect week', tip: 'Reach your daily goal 7 days in a row' },
  { id: 'earlyBird', emoji: '🌅', metric: 'earlyStarts', goal: 1, unit: 'session',
    name: 'Early bird', tip: 'Start a session between 4:00 and 8:00' },
  { id: 'nightOwl', emoji: '🦉', metric: 'lateStarts', goal: 1, unit: 'session',
    name: 'Night owl', tip: 'Start a session between 22:00 and 4:00' },
  { id: 'deepFocus', emoji: '🧠', metric: 'longestSession', goal: 90, unit: 'min',
    name: 'Deep focus', tip: 'Focus for 90 minutes in one session' },
  { id: 'marathon', emoji: '🏔️', metric: 'longestSession', goal: 180, unit: 'min',
    name: 'Marathon', tip: 'Focus for 3 hours in one session' },
  { id: 'bigDay', emoji: '💪', metric: 'bestDay', goal: 4, unit: 'h',
    name: 'Big day', tip: 'Focus for 4 hours in a single day' },
  { id: 'subjects3', emoji: '📚', metric: 'subjects', goal: 3, unit: 'subjects',
    name: 'Explorer', tip: 'Study 3 different subjects' },
  { id: 'subjects5', emoji: '📚', metric: 'subjects', goal: 5, unit: 'subjects',
    name: 'Polymath', tip: 'Study 5 different subjects' },
  { id: 'specialist', emoji: '🎓', metric: 'bestSubject', goal: 25, unit: 'h',
    name: 'Specialist', tip: 'Study one subject for 25 hours in total' },
  { id: 'weekend', emoji: '🎉', metric: 'weekends', goal: 1, unit: 'weekend',
    name: 'Weekend warrior', tip: `Study at least ${STREAK_MIN} min on both Saturday and Sunday of the same weekend` },
  { id: 'comeback', emoji: '🔄', metric: 'comebacks', goal: 1, unit: 'comeback',
    name: 'Comeback', tip: 'Study again after a break of 7 days or more' },
  ...[25, 100].map((n) => ({
    id: `tasks${n}`, emoji: '✔️', metric: 'tasksDone', goal: n, unit: 'tasks',
    name: n === 25 ? 'Task tackler' : 'Task master', tip: `Finish ${n} tasks`,
  })),
];

function achievementMetrics() {
  const perWeek = {};
  for (const k of state.sessionLog) {
    const w = dayKey(startOfWeek(parseKey(k)));
    perWeek[w] = (perWeek[w] || 0) + 1;
  }
  const goalMs = state.settings.dailyGoal * 60000;
  const studied = Object.keys(state.history).filter((k) => dayMs(k) >= STREAK_MIN * 60000).sort();
  const studiedSet = new Set(studied);
  const DAY = 86400000;
  const subjects = Object.entries(subjectTotals(null, null)).filter(([id, ms]) => id !== 'none' && ms > 0);
  return {
    hours: totalMinutes() / 60,
    streak: streaks().best,
    sessions: state.sessionCount,
    bestWeek: Math.max(0, ...Object.values(perWeek)),
    goalDays: Object.keys(state.history).filter((k) => dayMs(k) >= goalMs).length,
    goalRun: longestRun(goalMs),
    earlyStarts: state.records.earlyStarts,
    lateStarts: state.records.lateStarts,
    longestSession: state.records.longestSessionMs / 60000,
    bestDay: Math.max(0, ...Object.keys(state.history).map(dayMs)) / 3600000,
    subjects: subjects.length,
    bestSubject: Math.max(0, ...subjects.map(([, ms]) => ms)) / 3600000,
    // Saturdays studied whose Sunday was studied too.
    weekends: studied.filter((k) => parseKey(k).getDay() === 6 && studiedSet.has(dayKey(addDays(parseKey(k), 1)))).length,
    // Studied days with 7 or more days off before them (rounded: a DST change makes a day 23 or 25 h).
    comebacks: studied.filter((k, i) => i > 0 && Math.round((parseKey(k) - parseKey(studied[i - 1])) / DAY) > 7).length,
    tasksDone: state.records.tasksDone,
  };
}

// Records badges that are newly reached and returns them. Unlocked badges stay unlocked,
// even if the metric drops later (a broken streak, a reset goal).
function checkAchievements() {
  const m = achievementMetrics();
  const fresh = ACHIEVEMENTS.filter((a) => !state.achievements[a.id] && m[a.metric] >= a.goal);
  if (!fresh.length) return [];
  const now = new Date().toISOString();
  for (const a of fresh) state.achievements[a.id] = now;
  save();
  return fresh;
}

function renderAchievements() {
  const m = achievementMetrics();
  const el = $('achievementGrid');
  el.innerHTML = '';
  let count = 0;
  for (const a of ACHIEVEMENTS) {
    const value = m[a.metric];
    // Reached during a running session but not recorded yet: show it, the done screen announces it.
    const when = state.achievements[a.id] || (value >= a.goal ? new Date().toISOString() : null);
    if (when) count++;
    const badge = document.createElement('div');
    badge.className = 'badge' + (when ? ' unlocked' : '');
    const icon = document.createElement('div');
    icon.className = 'badge-icon';
    icon.textContent = a.emoji;
    const name = document.createElement('div');
    name.className = 'badge-name';
    name.textContent = a.name;
    const sub = document.createElement('div');
    sub.className = 'badge-sub';
    badge.append(icon, name, sub);
    if (when) {
      const date = new Date(when).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' });
      sub.textContent = date;
      badge.dataset.tip = `${a.tip} · unlocked ${date}`;
    } else {
      // Hours under 10 get one decimal, so the first badges show progress early on.
      const shown = a.unit === 'h' && value < 10 ? Math.floor(value * 10) / 10 : Math.floor(value);
      sub.textContent = `${shown}/${a.goal} ${a.unit}`;
      badge.dataset.tip = a.tip;
      const meter = document.createElement('div');
      meter.className = 'meter';
      meter.innerHTML = `<div class="meter-fill" style="width:${Math.min(100, (value / a.goal) * 100)}%"></div>`;
      badge.appendChild(meter);
    }
    el.appendChild(badge);
  }
  $('achievementCount').textContent = `${count} of ${ACHIEVEMENTS.length}`;
}

// ---------- Share cards ----------

// An image (and a text version) of your week or all-time stats, to send to friends.
let sharePeriod = 'week';
// Same colours as the level tiers in styles.css.
const TIER_COLORS = { Bronze: '#cd8a4f', Silver: '#9ea8b6', Gold: '#e6b422', Platinum: '#4fc3d9', Diamond: '#a78bfa' };

// Name of the subject with the most time between start and end (null, null: all time), or '—'.
function topSubjectName(start, end) {
  const top = Object.entries(subjectTotals(start, end))
    .filter(([id, ms]) => id !== 'none' && ms > 0)
    .sort((a, b) => b[1] - a[1])[0];
  return top ? subjectName(top[0]) : '—';
}

function shareData(period) {
  const today = new Date();
  const total = totalMinutes();
  const level = levelInfo(total);
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
  const { cur, best } = streaks();

  if (period === 'week') {
    const start = startOfWeek(today);
    const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const minutes = days.map(minutesOn);
    const keys = days.map(dayKey);
    const weekMin = minutes.reduce((a, b) => a + b, 0);
    return {
      period,
      title: 'My study week',
      range: `${fmtDay(start)} – ${fmtDay(days[6])}`,
      big: fmtShort(weekMin),
      bigLabel: 'of focus this week',
      stats: [
        ['Sessions', String(state.sessionLog.filter((k) => keys.includes(k)).length)],
        ['Days studied', `${minutes.filter((m) => m >= STREAK_MIN).length}/7`],
        ['Daily goal met', `${minutes.filter((m) => m >= state.settings.dailyGoal).length}/7`],
        ['Current streak', plural(cur, 'day')],
        ['Best day', fmtShort(Math.max(...minutes))],
        ['Top subject', topSubjectName(start, days[6])],
      ],
      bars: days.map((d, i) => ({ label: d.toLocaleDateString(LOCALE, { weekday: 'short' }), min: minutes[i] })),
      level,
    };
  }

  const first = Object.keys(state.history).filter((k) => dayMs(k) > 0).sort()[0];
  const studiedDays = Object.keys(state.history).filter((k) => dayMs(k) >= STREAK_MIN * 60000).length;
  return {
    period,
    title: 'My study journey',
    range: first ? `Since ${fmtDay(parseKey(first))}` : 'Just getting started',
    big: fmtShort(total),
    bigLabel: 'of focus in total',
    stats: [
      ['Sessions', String(state.sessionCount)],
      ['Days studied', String(studiedDays)],
      ['Best streak', plural(best, 'day')],
      ['Achievements', `${ACHIEVEMENTS.filter((a) => state.achievements[a.id]).length}/${ACHIEVEMENTS.length}`],
      ['Best day', fmtShort(Math.max(0, ...Object.keys(state.history).map(dayMs)) / 60000)],
      ['Top subject', topSubjectName(null, null)],
    ],
    bars: null,
    level,
  };
}

// The same card as plain text, for chats that don't take images.
function shareText(data) {
  return [
    `📚 ${data.title} (${data.range})`,
    `⏱️ ${data.big} ${data.bigLabel}`,
    ...data.stats.map(([label, value]) => `• ${label}: ${value}`),
    `⭐ Level ${data.level.level} · ${data.level.title} (${data.level.tier})`,
    '— Study Timer',
  ].join('\n');
}

// Draws the card on a 1080×1080 canvas, a square that fits most chat apps.
// It uses the app's own colours (light or dark, whichever theme is showing), like a card on the Stats screen.
function drawShareCard(canvas, data) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return; // no canvas support (tests)
  const W = 1080, PAD = 80, FONT = '"Segoe UI", system-ui, sans-serif';
  const css = getComputedStyle(document.documentElement);
  const color = (name) => css.getPropertyValue(name).trim();
  const CARD = color('--card'), TEXT = color('--text'), MUTED = color('--muted');
  const BORDER = color('--border'), FOCUS = color('--focus');
  const tier = TIER_COLORS[data.level.tier];
  canvas.width = canvas.height = W;

  ctx.fillStyle = CARD;
  ctx.fillRect(0, 0, W, W);
  ctx.fillStyle = FOCUS;
  ctx.fillRect(0, 0, W, 12);

  const text = (str, x, y, size, fill, { weight = 400, align = 'left' } = {}) => {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillStyle = fill;
    ctx.textAlign = align;
    ctx.fillText(str, x, y);
  };

  text('STUDY TIMER', PAD, 110, 28, FOCUS, { weight: 700 });
  text(data.title, PAD, 190, 64, TEXT, { weight: 700 });
  text(data.range, PAD, 245, 34, MUTED);
  text(data.big, PAD, 420, 150, TEXT, { weight: 700 });
  text(data.bigLabel, PAD, 480, 38, MUTED);

  // Stats: 3 columns, 2 rows.
  const colW = (W - PAD * 2) / 3;
  data.stats.forEach(([label, value], i) => {
    const x = PAD + (i % 3) * colW, y = 590 + Math.floor(i / 3) * 120;
    let shown = value;
    ctx.font = `700 46px ${FONT}`;
    while (shown.length > 1 && ctx.measureText(shown).width > colW - 20) shown = shown.slice(0, -2) + '…';
    text(shown, x, y, 46, TEXT, { weight: 700 });
    text(label, x, y + 42, 26, MUTED);
  });

  const levelLine = `Level ${data.level.level} · ${data.level.title}`;
  if (data.bars) {
    // This week's days as bars, like the Stats chart: faded red, full red once the daily goal is met.
    const goal = state.settings.dailyGoal;
    const max = Math.max(goal, ...data.bars.map((b) => b.min));
    const top = 810, height = 120, slot = (W - PAD * 2) / 7, barW = slot * 0.5;
    data.bars.forEach((b, i) => {
      const x = PAD + i * slot + (slot - barW) / 2;
      if (b.min) {
        const h = Math.max(8, (b.min / max) * height);
        ctx.fillStyle = FOCUS;
        ctx.globalAlpha = b.min >= goal ? 1 : 0.5;
        ctx.beginPath();
        ctx.roundRect(x, top + height - h, barW, h, [8, 8, 0, 0]);
        ctx.fill();
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = BORDER;
        ctx.fillRect(x, top + height - 4, barW, 4);
      }
      text(b.label, x + barW / 2, top + height + 36, 24, MUTED, { align: 'center' });
    });
    text(levelLine, PAD, 1035, 30, TEXT, { weight: 600 });
  } else {
    // All time: the level with its progress bar.
    text(levelLine, PAD, 860, 48, TEXT, { weight: 700 });
    // Rounded meter in the tier colour, like the level card on the Stats screen.
    ctx.fillStyle = BORDER;
    ctx.beginPath();
    ctx.roundRect(PAD, 890, W - PAD * 2, 22, 11);
    ctx.fill();
    ctx.fillStyle = tier;
    ctx.beginPath();
    ctx.roundRect(PAD, 890, Math.max(22, (W - PAD * 2) * data.level.fraction), 22, 11);
    ctx.fill();
    text(`${fmtDuration(data.level.toNext)} to level ${data.level.level + 1}`, PAD, 955, 28, MUTED);
  }
  // Tier pill, bottom right.
  ctx.font = `700 26px ${FONT}`;
  const pillW = ctx.measureText(data.level.tier.toUpperCase()).width + 40;
  ctx.fillStyle = tier;
  ctx.beginPath();
  ctx.roundRect(W - PAD - pillW, 1000, pillW, 46, 23);
  ctx.fill();
  text(data.level.tier.toUpperCase(), W - PAD - pillW / 2, 1032, 26, '#1d2330', { weight: 700, align: 'center' });
}

function renderShareCard() {
  drawShareCard($('shareCanvas'), shareData(sharePeriod));
}

// Shows a short message next to the share buttons ("Copied!").
let shareStatusTimer = null;
function shareStatus(msg) {
  $('shareStatus').textContent = msg;
  clearTimeout(shareStatusTimer);
  shareStatusTimer = setTimeout(() => { $('shareStatus').textContent = ''; }, 2500);
}

function initShare() {
  document.querySelectorAll('#sharePeriod button').forEach((b) => {
    b.addEventListener('click', () => {
      sharePeriod = b.dataset.period;
      document.querySelectorAll('#sharePeriod button').forEach((x) => x.classList.toggle('active', x === b));
      renderShareCard();
    });
  });
  const fileName = () => `study-${sharePeriod === 'week' ? 'week' : 'all-time'}-${dayKey(new Date())}.png`;

  // The desktop app copies and saves through Electron; a plain browser uses its own clipboard and downloads.
  $('shareCopyImage').addEventListener('click', async () => {
    const url = $('shareCanvas').toDataURL('image/png');
    try {
      if (window.desktop) window.desktop.copyImage(url);
      else {
        const blob = await (await fetch(url)).blob();
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      }
      shareStatus('Image copied! Paste it in a chat.');
    } catch { shareStatus('Couldn’t copy the image. Try Save image.'); }
  });
  $('shareSaveImage').addEventListener('click', async () => {
    const url = $('shareCanvas').toDataURL('image/png');
    if (window.desktop) {
      try {
        if (await window.desktop.saveImage(url, fileName())) shareStatus('Image saved.');
      } catch { shareStatus('Couldn’t save the image.'); }
    } else {
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName();
      a.click();
    }
  });
  $('shareCopyText').addEventListener('click', async () => {
    const str = shareText(shareData(sharePeriod));
    try {
      if (window.desktop) window.desktop.copyText(str);
      else await navigator.clipboard.writeText(str);
      shareStatus('Text copied!');
    } catch { shareStatus('Couldn’t copy the text.'); }
  });
}

// "All levels" popup: every level grouped by tier, with what you reached and what's next.
const LEVEL_ROW_CLASS = { reached: 'got', current: 'got cur', next: 'locked next', locked: 'locked' };
function renderLevels() {
  const total = totalMinutes(), info = levelInfo(total), rows = levelTable(total);
  $('levelsSummary').textContent = `You've studied ${fmtDuration(total)} in all, so you're level ${info.level} · ${info.title}. ` +
    'Every 4 levels the badge moves up a tier.';
  const status = (r) => r.status === 'reached' ? '✓ Reached'
    : r.status === 'current' ? "You're here"
    : r.status === 'next' ? `${fmtDuration(r.toGo)} to go` : '';
  $('levelsList').innerHTML = LEVEL_TIERS.map((tier) => {
    const group = rows.filter((r) => r.tier === tier);
    const html = group.map((r) => `<div class="lv ${LEVEL_ROW_CLASS[r.status]}" data-level="${r.level}">` +
      `<span class="n">${r.level}</span><span class="t">${r.title}</span>` +
      `<span class="h">${r.hours ? `${r.hours} h` : 'Start'}</span><span class="s">${status(r)}</span></div>`).join('');
    return `<div class="lv-group" data-tier="${tier.toLowerCase()}">` +
      `<h3><i class="sw"></i>${tier} · levels ${group[0].level}–${group[group.length - 1].level}</h3>${html}</div>`;
  }).join('');
}

function openLevels() {
  const dlg = $('levelsDialog');
  if (dlg.open) return;
  renderLevels();
  dlg.showModal();
  dlg.querySelector('.lv.cur, .lv.next')?.scrollIntoView?.({ block: 'center' });
}

function initLevels() {
  const card = $('levelCard'), dlg = $('levelsDialog');
  card.addEventListener('click', openLevels);
  card.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation(); // Space would otherwise also pause a running session
    openLevels();
  });
  $('levelsClose').addEventListener('click', () => dlg.close());
  closeOnBackdropClick(dlg);
}

function initStats() {
  initLevels();
  document.querySelectorAll('#subjectPeriod button').forEach((b) => {
    b.addEventListener('click', () => {
      subjectPeriod = b.dataset.period;
      document.querySelectorAll('#subjectPeriod button').forEach((x) => x.classList.toggle('active', x === b));
      renderSubjectStats(new Date());
    });
  });
  $('editSubjectsBtn').addEventListener('click', () => {
    openSettings();
    $('subjectsCard').scrollIntoView({ block: 'start' });
  });
  $('statsBtn').addEventListener('click', () => show('stats'));
  $('doneStatsBtn').addEventListener('click', () => show('stats'));
  $('statsBack').addEventListener('click', () => show(state.session ? 'session' : 'setup'));

  // One shared tooltip for every chart mark with a data-tip.
  const tip = $('tooltip');
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest('[data-tip]');
    if (!t) { tip.hidden = true; return; }
    tip.textContent = t.dataset.tip;
    tip.hidden = false;
    const r = t.getBoundingClientRect();
    const left = Math.min(window.innerWidth - tip.offsetWidth - 8, Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2));
    tip.style.left = `${left}px`;
    tip.style.top = `${r.top - tip.offsetHeight - 8}px`;
  });
}

// ---------- Planner ----------

// Plans for exams and projects. A subject can have several (an exam and a project, say). Each session counts
// toward the plan picked under "Counts toward" on the start screen, or toward none, and a plan's progress is
// only the sessions done for it (state.planHistory), so no study time ever counts twice.
const planner = { month: null, selected: null, focus: null, finishedOpen: false, finishedAll: false, resetNote: false, openTopics: new Set() }; // what the Planner screen shows; not saved
let planFormTopics = []; // the popup's copy of the plan's topics, saved only with the plan
let planFormType = 'Exam', planFormSubject = null, planEditing = null; // planEditing: id of the plan in the popup, or null for a new one

function todayKey() { return dayKey(new Date()); }
function keyAdd(k, n) { return dayKey(addDays(parseKey(k), n)); }
function daysBetween(a, b) { return Math.round((parseKey(b) - parseKey(a)) / 864e5); }
function fmtDayShort(k) { return parseKey(k).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }); }
function fmtDayLong(k) { return parseKey(k).toLocaleDateString(LOCALE, { weekday: 'long', day: 'numeric', month: 'long' }); }

// Day keys for the whole weeks (Monday first) that cover a month (0–11).
function monthGrid(year, month) {
  const first = new Date(year, month, 1), offset = (first.getDay() + 6) % 7;
  const weeks = Math.ceil((offset + new Date(year, month + 1, 0).getDate()) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => dayKey(addDays(first, i - offset)));
}

// A subject's plans that are still running (deadline today or later), soonest deadline first.
function activePlans(subjectId, plans = state.plans, today = todayKey()) {
  return plans.filter((p) => p.subjectId === subjectId && p.deadline >= today)
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
}

// The plan picked for you: the one with the most time planned for today, otherwise the soonest deadline.
function defaultPlan(plans, planned = state.planned, today = todayKey()) {
  const todays = planned[today] || {};
  return [...plans].sort((a, b) => (todays[b.id] || 0) - (todays[a.id] || 0))[0] || null;
}

// The plan the next session counts toward: what you picked under "Counts toward" if it still fits the
// subject, "No plan" (null) if you chose that, or the automatic pick (never a plan that's already done,
// unless the subject has nothing else).
function currentPlanId() {
  const plans = activePlans(currentSubjectId());
  if (!plans.length || state.settings.planId === 'none') return null;
  if (plans.some((p) => p.id === state.settings.planId)) return state.settings.planId;
  const open = plans.filter((p) => !planDone(p));
  return defaultPlan(open.length ? open : plans).id;
}
function planById(id) { return state.plans.find((p) => p.id === id) || null; }

// Compact time for calendar cells: 90 → "1:30", 60 → "1h", 45 → "45m".
function fmtHM(min) {
  min = Math.round(min);
  const h = Math.floor(min / 60), m = min % 60;
  return h && m ? `${h}:${pad(m)}` : h ? `${h}h` : `${m}m`;
}

// The plans planned on a day, with their minutes, in the order of the plans list (plans that no longer exist
// are skipped). The same order every day, so the calendar's pills line up.
function plannedOn(k) {
  const day = state.planned[k] || {};
  return state.plans.filter((p) => day[p.id] > 0).map((plan) => ({ plan, min: day[plan.id] }));
}

// Sets the minutes of a plan on a day, from 0 to 12 h (typed exactly; − / + move it 15 minutes).
// 0 takes the plan off that day.
function setPlanned(k, id, min) {
  min = Math.max(0, Math.min(720, Math.round(min) || 0));
  const day = (state.planned[k] ??= {});
  if (min) day[id] = min;
  else delete day[id];
  if (!Object.keys(day).length) delete state.planned[k];
}

// Reads a typed study time as minutes: "1:30", "90", "90m", "1h 30", "1h30m", "1.5h". null if it isn't one.
function parseDuration(text) {
  const t = String(text).trim().toLowerCase().replace(',', '.');
  let m = t.match(/^(\d{1,2}):(\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = t.match(/^(?:(\d+(?:\.\d+)?)\s*h)?\s*(?:(\d+)\s*(?:m|min|mins)?)?$/);
  if (!m || (!m[1] && !m[2])) return null;
  return Math.round((m[1] ? parseFloat(m[1]) * 60 : 0) + (m[2] ? Number(m[2]) : 0));
}

// Makes the next day the same as this one (plans already past their deadline by then are left out).
// Both days count as set by hand, so they're pinned before the plans rebalance.
function copyDayToNext(k) {
  const next = keyAdd(k, 1), today = todayKey(), plans = [];
  const ids = new Set([...Object.keys(state.planned[k] || {}), ...Object.keys(state.planned[next] || {})]);
  for (const id of ids) {
    const plan = planById(id);
    if (!plan) continue;
    setPlanned(next, id, plan.deadline >= next ? state.planned[k]?.[id] || 0 : 0);
    pinDay(plan, next);
    if (k >= today) pinDay(plan, k);
    plans.push(plan);
  }
  for (const p of plans) rebalancePlan(p);
  return next;
}

// Minutes studied toward a plan on a day: the sessions that counted toward it.
function planStudiedOn(plan, k, planHistory = state.planHistory) {
  return (planHistory[k]?.[plan.id] || 0) / 60000;
}
function planStudied(plan, planHistory = state.planHistory) {
  return Object.keys(planHistory).reduce((a, k) => a + planStudiedOn(plan, k, planHistory), 0);
}
function planPlanned(plan, planned = state.planned) {
  return Object.values(planned).reduce((a, day) => a + (day[plan.id] || 0), 0);
}

// Days you set by hand on a balanced plan are "pinned": the balancer works around them.
function isPinned(plan, k) { return (plan.pinned || []).includes(k); }
function pinDay(plan, k) { if (plan.auto && !isPinned(plan, k)) (plan.pinned ??= []).push(k); }
function unpinDay(plan, k) { plan.pinned = (plan.pinned || []).filter((d) => d !== k); }
function isDayOff(k, daysOff = state.daysOff) { return daysOff.includes(k); }

// A plan that wasn't balanced has days you set by hand. Pins them (from today on) before it starts being
// balanced, so the balancer works around them instead of wiping them.
function pinSetByHand(plan, today = todayKey(), planned = state.planned) {
  if (plan.auto) return;
  for (const [k, day] of Object.entries(planned)) {
    if (k >= today && day[plan.id] > 0 && !isPinned(plan, k)) (plan.pinned ??= []).push(k);
  }
}

// What you studied for a plan before today, and what's planned for it from today on.
function studiedBefore(plan, today = todayKey(), planHistory = state.planHistory) {
  return Object.keys(planHistory).filter((k) => k < today).reduce((a, k) => a + planStudiedOn(plan, k, planHistory), 0);
}
function plannedFrom(plan, today = todayKey(), planned = state.planned) {
  return Object.entries(planned).filter(([k]) => k >= today).reduce((a, [, day]) => a + (day[plan.id] || 0), 0);
}
// The time a plan still needs that isn't planned on today or a later day (below 0: more than it needs).
function planMissing(plan, today = todayKey()) {
  return plan.needMin - studiedBefore(plan, today) - plannedFrom(plan, today);
}

// Keeps a plan balanced (only plans with auto: true). The days you set yourself are pinned and keep their time;
// the other days from today to the deadline share what's still needed (hours needed minus what you studied
// before today, minus the pinned days), evenly in 15-minute pieces and at most 12 h a day. Only weekdays are
// used, unless the plan has weekends on, and days off are always skipped. So putting more on one day leaves
// less for the others, and a day you skip or cut short moves to the days left.
// Returns true if any day changed.
function rebalancePlan(plan, today = todayKey(), planned = state.planned, planHistory = state.planHistory, daysOff = state.daysOff) {
  if (!plan.auto || plan.deadline < today) return false;
  const snapshot = () => JSON.stringify(Object.keys(planned).filter((k) => k >= today && planned[k][plan.id])
    .sort().map((k) => [k, planned[k][plan.id]]));
  const before = snapshot();
  let left = plan.needMin - studiedBefore(plan, today, planHistory);
  for (const [k, day] of Object.entries(planned)) {
    if (k < today || !(plan.id in day)) continue;
    if (isPinned(plan, k)) left -= day[plan.id];
    else { delete day[plan.id]; if (!Object.keys(day).length) delete planned[k]; } // worked out again below
  }
  const days = [];
  for (let k = today > plan.created ? today : plan.created; k <= plan.deadline; k = keyAdd(k, 1)) {
    const open = plan.weekends || (parseKey(k).getDay() + 6) % 7 < 5;
    if (open && !isPinned(plan, k) && !isDayOff(k, daysOff)) days.push(k);
  }
  if (left > 0 && days.length) {
    // Every day gets the same number of 15-minute pieces; the first days get one more if it doesn't divide.
    const pieces = Math.ceil(left / 15), each = Math.floor(pieces / days.length), extra = pieces % days.length;
    days.forEach((k, i) => {
      const min = Math.min(720, (each + (i < extra ? 1 : 0)) * 15);
      if (min) (planned[k] ??= {})[plan.id] = min;
    });
  }
  return snapshot() !== before;
}

// Rebalances every plan, and saves if anything moved (say, a day went by with less studied than planned).
function rebalanceAll() {
  let changed = false;
  for (const p of state.plans) changed = rebalancePlan(p) || changed;
  if (changed) save();
  return changed;
}

// A change you make by hand to a plan's time on a day: that day is pinned and the plan's other days adjust.
function setByHand(k, id, min) {
  const plan = planById(id);
  setPlanned(k, id, min);
  if (plan) { pinDay(plan, k); rebalancePlan(plan); }
}

// A plan is done once you've studied all its hours, and finished once it's done or its deadline has passed.
function planDone(plan, planHistory = state.planHistory) { return planStudied(plan, planHistory) >= plan.needMin; }
function planFinished(plan, today = todayKey(), planHistory = state.planHistory) {
  return plan.deadline < today || planDone(plan, planHistory);
}
// Finished plans, the most recent deadline first.
function finishedPlans(plans = state.plans, today = todayKey(), planHistory = state.planHistory) {
  return plans.filter((p) => planFinished(p, today, planHistory)).sort((a, b) => b.deadline.localeCompare(a.deadline));
}

// Marks a day as off (or back on): balanced plans skip it. What you set by hand there stays.
function setDayOff(k, off) {
  if (off === isDayOff(k)) return;
  state.daysOff = off ? [...state.daysOff, k] : state.daysOff.filter((d) => d !== k);
  rebalanceAll();
}

// Time set by hand on a day: a plan you plan yourself, or a balanced plan with the day pinned.
function hasManualTime(k) {
  return dayRows(k).some(({ plan }) => !plan.auto || isPinned(plan, k));
}
// Takes back what you set by hand on a day. Plans you plan yourself lose that time; balanced plans are
// unpinned and balance the day again (unless it's a day off, or a weekend they don't use). Days off stay off.
function resetDay(k) {
  for (const { plan } of dayRows(k)) {
    if (plan.auto) unpinDay(plan, k);
    setPlanned(k, plan.id, 0);
  }
  rebalanceAll();
}

// Where a running plan stands: the days left, and how many minutes behind you are: what was planned on past
// days and not studied. Studying more than planned today catches up too. Days from before the last
// "Reset stats" don't count, since what you studied then is gone.
// A balanced plan moves missed time to later days, so their amounts repeat part of what you already owed.
// When a day's amount went up, that increase (up to its share of the debt) isn't counted a second time.
function planNudge(plan, today = todayKey(), planned = state.planned, planHistory = state.planHistory, since = state.progressSince || '') {
  const daysLeft = daysBetween(today, plan.deadline);
  if (planFinished(plan, today, planHistory)) return { daysLeft, behind: 0 };
  // The day of the reset is left out too: what was studied then before resetting is gone.
  const days = [...new Set([...Object.keys(planned), ...Object.keys(planHistory)])].filter((k) => k > since && k < today).sort();
  let owed = 0, last = 0;
  for (const k of days) {
    const min = planned[k]?.[plan.id] || 0;
    let moved = 0;
    if (plan.auto && min && owed > 0 && !isPinned(plan, k)) {
      moved = Math.min(owed / openDays(plan, k), Math.max(0, min - last));
    }
    if (min && !isPinned(plan, k)) last = min;
    owed += min - moved - planStudiedOn(plan, k, planHistory);
  }
  const extraToday = Math.max(0, planStudiedOn(plan, today, planHistory) - (planned[today]?.[plan.id] || 0));
  const missing = plan.needMin - planStudied(plan, planHistory);
  return { daysLeft, behind: Math.max(0, Math.round(Math.min(owed - extraToday, missing))) };
}

// How many days a balanced plan could use from `from` to its deadline.
function openDays(plan, from) {
  let n = 0;
  for (let k = from; k <= plan.deadline; k = keyAdd(k, 1)) {
    if ((plan.weekends || (parseKey(k).getDay() + 6) % 7 < 5) && !isPinned(plan, k) && !isDayOff(k)) n++;
  }
  return Math.max(1, n);
}

function fmtDaysLeft(n) { return n === 0 ? 'due today' : `${n} day${n === 1 ? '' : 's'} left`; }

// The topics of a plan: an optional checklist of chapters or parts, [{ id, text, done }].
function topicCount(plan) {
  const list = plan.topics || [];
  return { done: list.filter((t) => t.done).length, total: list.length };
}
function newTopicId() { return `t${Date.now()}${Math.random().toString(36).slice(2, 7)}`; }
function setTopicDone(planId, topicId, done) {
  const topic = planById(planId)?.topics?.find((t) => t.id === topicId);
  if (!topic) return;
  topic.done = done;
  syncTopicTasks(planById(planId));
}
// A task made from a topic ({ planId, topicId }) is the same piece of work: it follows the topic's name and tick.
function syncTopicTasks(plan) {
  for (const task of state.tasks) {
    const topic = task.planId === plan.id && plan.topics?.find((t) => t.id === task.topicId);
    if (topic) { task.text = topic.text; task.done = !!topic.done; }
  }
}

// The unticked topics of the plan the next session counts toward that aren't tasks yet.
function topicsToOffer() {
  const plan = planById(currentPlanId());
  const taken = new Set(state.tasks.filter((t) => t.planId === plan?.id).map((t) => t.topicId));
  return { plan, topics: (plan?.topics || []).filter((t) => !t.done && !taken.has(t.id)) };
}

function addTopicTasks(ids) {
  const { plan, topics } = topicsToOffer();
  for (const t of topics.filter((x) => ids.includes(x.id))) {
    state.tasks.push({ id: Date.now() + Math.random(), text: t.text, done: false, planId: plan.id, topicId: t.id });
  }
  save();
  renderTasks();
}

function renderTopicOffer() {
  const { topics } = topicsToOffer(), el = $('topicOffer');
  el.hidden = !topics.length;
  el.innerHTML = '';
  if (!topics.length) return;
  const label = document.createElement('span');
  label.className = 'field-label';
  label.textContent = 'Topics left in this plan';
  el.appendChild(label);
  for (const t of topics) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.topic = t.id;
    b.textContent = `+ ${t.text}`;
    el.appendChild(b);
  }
  if (topics.length > 1) {
    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'chip add';
    all.dataset.all = '';
    all.textContent = 'Add all';
    el.appendChild(all);
  }
}

// ---- Planner reminders ----
// A notification about the plans that need attention, when the app starts or at a time you choose, at most
// once a day. The app has to be open: it doesn't run in the background.
const REMINDER_DAYS = 7;  // plans due this soon are mentioned even when you're on track
const REMINDER_LINES = 3; // Windows cuts longer notifications off

function reminderLines(today = todayKey()) {
  const due = state.plans.filter((p) => !planFinished(p, today))
    .map((p) => ({ p, ...planNudge(p, today) }))
    .filter((x) => x.daysLeft <= REMINDER_DAYS || x.behind > 0)
    .sort((a, b) => a.daysLeft - b.daysLeft);
  const lines = due.slice(0, REMINDER_LINES).map(({ p, daysLeft, behind }) => {
    const when = daysLeft === 0 ? 'is due today' : daysLeft === 1 ? 'is due tomorrow' : `in ${daysLeft} days`;
    return `${p.name} ${when}${behind ? `, you’re ${fmtMinutes(behind)} behind` : ''}`;
  });
  if (due.length > lines.length) lines.push(`and ${due.length - lines.length} more`);
  return lines;
}

function checkReminder() {
  const { mode, time } = state.settings.reminder, today = todayKey();
  if (mode === 'off' || state.reminderShown === today) return;
  const now = new Date();
  if (mode === 'time' && `${pad(now.getHours())}:${pad(now.getMinutes())}` < time) return;
  const lines = reminderLines(today);
  if (!lines.length) return;
  if (!notify('Study Timer', lines.join('\n'))) return;
  state.reminderShown = today;
  save();
}

// Removes a plan, every hour planned for it and its own progress. The study time itself stays in your stats.
function removePlan(id) {
  state.plans = state.plans.filter((p) => p.id !== id);
  for (const days of [state.planned, state.planHistory]) {
    for (const [k, day] of Object.entries(days)) {
      delete day[id];
      if (!Object.keys(day).length) delete days[k];
    }
  }
  if (state.settings.planId === id) state.settings.planId = null;
  if (state.session?.planId === id) state.session.planId = null; // the rest of the session counts toward no plan
  if (planner.focus === id) planner.focus = null;
}

// How many finished plans are listed before "Show all".
const FINISHED_SHOWN = 5;

// For a finished plan: what you had planned on its days up to today against what you studied.
function planReview(p, today, studied) {
  // A balanced plan moves missed time to later days, so adding up its days would count it again and again.
  if (p.auto || p.wasAuto || !planFinished(p, today)) return '';
  const since = state.progressSince || '';
  const planned = Object.entries(state.planned).filter(([k]) => k > since && k <= today)
    .reduce((a, [, day]) => a + (day[p.id] || 0), 0);
  return planned ? `<span class="pl-num">You planned ${fmtShort(planned)} and studied ${fmtShort(studied)}</span>` : '';
}

// One plan as a card, with its progress and where it stands.
function planCard(p, today) {
  const left = daysBetween(today, p.deadline), color = subjectColor(p.subjectId);
  const due = left < 0 ? 'deadline passed' : fmtDaysLeft(left);
  const { behind } = planNudge(p, today);
  const card = document.createElement('button');
  card.className = 'pl-card' + (planner.focus === p.id ? ' on' : '');
  card.dataset.plan = p.id;
  card.style.setProperty('--c', color);
  card.setAttribute('aria-pressed', planner.focus === p.id);
  card.title = 'Click to highlight this plan on the calendar';
  // "Planned ahead" is today and later: past days you skipped don't count as planned any more.
  const studied = planStudied(p), planned = plannedFrom(p, today), unplanned = planMissing(p, today);
  const status = studied >= p.needMin ? '<span class="pl-stat ok">🎉 Done: you studied all the hours</span>'
    : left < 0 ? `<span class="pl-stat">Deadline passed with ${fmtShort(p.needMin - studied)} left</span>`
    : unplanned > 0 ? `<span class="pl-stat warn">⚠ ${fmtShort(unplanned)} still unplanned</span>`
    : `<span class="pl-stat ok">✓ Fully planned${p.auto ? ', and keeps itself balanced' : ''}</span>`;
  card.innerHTML = `<span class="pl-name"><span class="dot" style="background:${color}"></span>${escapeHtml(p.name)}</span>` +
    `<span class="pl-meta">${p.type} · ${escapeHtml(subjectName(p.subjectId))} · due ${fmtDayShort(p.deadline)} (${due})${p.weekends && p.auto ? ' · weekends on' : ''}</span>` +
    `<span class="meter"><span class="meter-fill" style="width:${Math.min(100, (studied / p.needMin) * 100)}%"></span></span>` +
    `<span class="pl-num">${fmtShort(studied)} studied of ${fmtShort(p.needMin)} · ${fmtShort(planned)} planned ahead` +
    (p.topics?.length ? ` · ${topicCount(p).done}/${p.topics.length} topics` : '') + `</span>${status}` +
    (behind ? `<span class="pl-stat warn">⏰ You’re behind by ${fmtMinutes(behind)}</span>` : '') +
    planReview(p, today, studied);
  return card;
}

// A card with its own Edit and Delete buttons, so no plan has to be selected first.
function planItem(p, today) {
  const item = document.createElement('div');
  item.className = 'pl-item';
  item.appendChild(planCard(p, today));
  const tools = document.createElement('div'), name = escapeHtml(p.name);
  tools.className = 'pl-tools';
  tools.innerHTML = `<button data-act="edit" data-id="${p.id}" title="Edit plan" aria-label="Edit ${name}">✎</button>` +
    `<button data-act="delete" data-id="${p.id}" title="Delete plan" aria-label="Delete ${name}">🗑</button>`;
  item.appendChild(tools);
  if (p.topics?.length) item.appendChild(planTopicsBox(p));
  return item;
}

// The tick list under a plan card, folded until you open it.
function planTopicsBox(p) {
  const box = document.createElement('details');
  box.className = 'pl-topics';
  box.open = planner.openTopics.has(p.id);
  const summary = document.createElement('summary');
  summary.textContent = 'Topics';
  box.appendChild(summary);
  box.addEventListener('toggle', () => planner.openTopics[box.open ? 'add' : 'delete'](p.id));
  for (const t of p.topics) {
    const label = document.createElement('label');
    label.className = 'check' + (t.done ? ' done' : '');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!t.done;
    cb.addEventListener('change', () => {
      setTopicDone(p.id, t.id, cb.checked);
      save();
      renderPlanList();
    });
    const text = document.createElement('span');
    text.textContent = t.text;
    label.append(cb, text);
    box.appendChild(label);
  }
  return box;
}

function renderPlanList() {
  const el = $('planList'), today = todayKey();
  el.innerHTML = state.plans.length ? '' : '<p class="summary">No plans yet. Add an exam or a project with “+ New plan”.</p>';
  for (const p of state.plans) if (!planFinished(p, today)) el.appendChild(planItem(p, today));
  const finished = finishedPlans(state.plans, today);
  if (finished.length) {
    const box = document.createElement('details');
    box.className = 'pl-finished';
    box.open = planner.finishedOpen;
    box.innerHTML = `<summary>Finished (${finished.length})</summary>`;
    box.addEventListener('toggle', () => { planner.finishedOpen = box.open; });
    for (const p of planner.finishedAll ? finished : finished.slice(0, FINISHED_SHOWN)) {
      const item = planItem(p, today), acts = document.createElement('div');
      acts.className = 'pl-actions';
      // Past the deadline, more hours need more days, so the deadline comes first.
      acts.innerHTML = p.deadline < today ? `<button data-act="extend" data-id="${p.id}">Extend deadline</button>`
        : `<button data-act="more" data-id="${p.id}">Add more hours</button>`;
      item.appendChild(acts);
      box.appendChild(item);
    }
    const foot = document.createElement('div');
    foot.className = 'pl-finished-foot';
    foot.innerHTML = (finished.length > FINISHED_SHOWN
      ? `<button data-act="showAll">${planner.finishedAll ? 'Show fewer' : `Show all (${finished.length})`}</button>` : '') +
      '<button class="danger" data-act="clearFinished">Clear finished…</button>';
    box.appendChild(foot);
    el.appendChild(box);
  }
  $('autoFillBtn').disabled = !state.plans.some((p) => p.deadline >= today && (!p.auto || planMissing(p, today) > 0));
}

// Asks first, then deletes a plan, its planned hours and its progress.
async function deletePlanFlow(id) {
  const p = planById(id);
  if (!p) return;
  const ok = await askConfirm({
    title: `Delete “${p.name}”?`,
    text: 'The plan and the hours planned for it are removed. The time you studied stays in your stats. This can’t be undone.',
    yes: 'Delete plan',
    no: 'Cancel',
  });
  if (!ok || !planById(p.id)) return;
  removePlan(p.id);
  save();
  renderPlanner();
}

// Asks first, then deletes every finished plan (done, or past its deadline).
async function clearFinishedFlow() {
  const finished = finishedPlans(), done = finished.filter((p) => planDone(p)).length, late = finished.length - done;
  if (!finished.length) return;
  const parts = [done && `${done} done`, late && `${late} past their deadline`].filter(Boolean).join(', ');
  const ok = await askConfirm({
    title: `Delete ${finished.length} finished plan${finished.length === 1 ? '' : 's'}?`,
    text: `(${parts}) Their planned hours and progress are removed. The time you studied stays in your stats. This can’t be undone.`,
    yes: 'Delete finished plans',
    no: 'Cancel',
  });
  if (!ok) return;
  for (const p of finishedPlans()) removePlan(p.id); // plans that finished while the question was open count too
  planner.finishedAll = false;
  save();
  renderPlanner();
  renderTodayPlan();
  renderPlanPick();
}

function renderCalendar() {
  const { year, month } = planner.month, today = todayKey();
  $('calTitle').textContent = new Date(year, month, 1).toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' });
  const cal = $('calendar');
  cal.innerHTML = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="dow">${d}</div>`).join('');
  for (const k of monthGrid(year, month)) {
    const d = parseKey(k), weekday = (d.getDay() + 6) % 7;
    const cell = document.createElement('button');
    cell.className = ['cell', d.getMonth() !== month && 'other', weekday > 4 && 'weekend', k === today && 'today',
      k === planner.selected && 'sel', isDayOff(k) && 'dayoff'].filter(Boolean).join(' ');
    cell.dataset.day = k;
    cell.setAttribute('aria-pressed', k === planner.selected);
    cell.setAttribute('aria-label', fmtDayLong(k));
    const flags = state.plans.filter((p) => p.deadline === k)
      .map((p) => `<span class="flag" title="Deadline: ${escapeHtml(p.name)}">🎯</span>`).join('');
    const items = plannedOn(k);
    // One pill per plan in its subject's colour; the others fade while a plan is highlighted.
    const pills = items.map(({ plan, min }) => {
      const pinned = plan.auto && isPinned(plan, k); // set by you, shown in bold
      return `<span class="pill${planner.focus && planner.focus !== plan.id ? ' faded' : ''}${pinned ? ' pinned' : ''}" ` +
        `style="--c:${subjectColor(plan.subjectId)}" title="${escapeHtml(plan.name)}: ${fmtMinutes(min)}${pinned ? ' (set by you)' : ''}">${fmtHM(min)}</span>`;
    }).join('');
    cell.innerHTML = `<span class="dn">${d.getDate()}</span>${flags}${pills}${dayTotalHtml(k, items)}` +
      (isDayOff(k) ? '<span class="off-tag">Day off</span>' : '');
    cal.appendChild(cell);
  }
}

// The total under a calendar day: what's planned, and up to today what was studied for those plans.
// A past day shows in amber when less was studied than planned.
function dayTotalHtml(k, items) {
  const planned = items.reduce((a, x) => a + x.min, 0);
  if (!planned) return '';
  const today = todayKey();
  if (k > today) return `<span class="tot">${fmtHM(planned)}</span>`;
  const studied = items.reduce((a, x) => a + planStudiedOn(x.plan, k), 0);
  return `<span class="tot${k < today && studied < planned ? ' short' : ''}" title="Studied / planned">${fmtHM(studied)} / ${fmtHM(planned)}</span>`;
}

// The rows of the day panel: the plans planned that day, plus balanced plans you pinned at 0 there
// (so the day stays free for them, and you can unpin it).
function dayRows(k) {
  const rows = plannedOn(k);
  for (const plan of state.plans) {
    if (plan.auto && plan.deadline >= k && isPinned(plan, k) && !rows.some((r) => r.plan.id === plan.id)) rows.push({ plan, min: 0 });
  }
  return rows;
}

function renderDayPanel() {
  const k = planner.selected, today = todayKey(), past = k < today, items = dayRows(k);
  const total = items.reduce((a, x) => a + x.min, 0);
  const tag = k === today ? '<span class="tile-sub">Today</span>' : past ? '<span class="tile-sub">Past day</span>' : '';
  const off = isDayOff(k);
  let html = `<h2><span>${fmtDayLong(k)}</span>${tag}${off ? '<span class="off-tag on">Day off</span>' : ''}</h2>`;
  if (off) html += '<p class="empty-day">Balanced plans skip this day. You can still add time by hand.</p>';
  if (!items.length) html += `<p class="empty-day">${past ? 'Nothing was planned for this day.' : 'Nothing planned for this day yet.'}</p>`;
  for (const { plan, min } of items) {
    const name = escapeHtml(plan.name);
    // Days before today can't be planned any more, so they only show what was planned.
    const amount = past ? `<b class="d-min">${fmtShort(min)}</b>`
      : `<span class="stepper"><button data-step="-15" data-plan="${plan.id}" aria-label="15 minutes less of ${name}">−</button>` +
        // Click the time to type it (see startTimeEdit).
        `<button class="d-time-btn" data-edit="${plan.id}" title="Click to type the time" aria-label="Time for ${name}: ${fmtMinutes(min)}. Click to type it">${fmtShort(min)}</button>` +
        `<button data-step="15" data-plan="${plan.id}" aria-label="15 minutes more of ${name}">+</button></span>`;
    // Balanced plans: 📌 on a day you set yourself (click to let it adjust again), "auto" on the others.
    const pin = past || !plan.auto ? ''
      : isPinned(plan, k) ? `<button class="d-pin" data-unpin="${plan.id}" title="You set this day yourself. Click to let it adjust by itself again" aria-label="Unpin ${name} on this day">📌</button>`
      : '<span class="d-auto" title="Adjusts by itself to keep the plan balanced. Change it and it’s pinned">auto</span>';
    html += `<div class="d-row"><span class="nm"><span class="dot" style="background:${subjectColor(plan.subjectId)}"></span>${name}</span>` +
      `${amount}${pin}<span class="st">${dayStudiedText(plan, k)}</span></div>`;
  }
  const addable = past ? [] : state.plans.filter((p) => p.deadline >= k && !items.some((x) => x.plan.id === p.id));
  if (addable.length) {
    html += `<div class="d-add"><select id="dayAdd" aria-label="Add a plan to this day"><option value="">+ Add a plan to this day…</option>` +
      addable.map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`).join('') + '</select></div>';
  }
  html += `<div class="d-foot"><span class="sum">Planned <b>${fmtShort(total)}</b>${daySummaryExtra(k, items)}</span>` +
    `<span class="btns"><button id="dayOffBtn" aria-pressed="${off}" ${past ? 'disabled' : ''} title="${off ? 'Let balanced plans use this day again' : 'Balanced plans will skip this day'}">${off ? 'Use this day again' : 'Day off'}</button>` +
    `<button id="copyDayBtn" ${items.length && keyAdd(k, 1) >= today ? '' : 'disabled'}>Copy to next day</button>` +
    `<button id="clearDayBtn" ${past ? 'disabled' : ''} title="Remove the time you set by hand on this day. Balanced plans go back to balancing it">Reset day</button></span></div>`;
  if (planner.resetNote) html += '<p class="summary reset-note" role="status">Nothing set by hand on this day. Use Day off to keep it free.</p>';
  $('dayPanel').innerHTML = html;
}

// Clicking a plan's time in the day panel turns it into a text box: type 1:30, 90 or 1h 30, then Enter.
function startTimeEdit(btn) {
  const id = btn.dataset.edit;
  if (planner.stale) { // a box that just closed hasn't been redrawn yet
    renderPlanner();
    btn = $('dayPanel').querySelector(`[data-edit="${id}"]`);
  }
  const min = state.planned[planner.selected]?.[id] || 0;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'd-time-input';
  input.dataset.plan = id;
  input.value = `${Math.floor(min / 60)}:${pad(min % 60)}`;
  input.title = 'Type 1:30, 90 or 1h 30, then press Enter (Esc cancels)';
  input.setAttribute('aria-label', btn.getAttribute('aria-label').replace('Click to type it', 'Type the time'));
  btn.replaceWith(input);
  input.focus();
  input.select();
}

// Saves (keep) or cancels a typed time. Something that isn't a time stays in the box, marked, until fixed or Esc.
function finishTimeEdit(input, keep) {
  if (input.dataset.done) return; // already handled (Enter, then the box losing focus)
  if (keep) {
    const min = parseDuration(input.value);
    if (min == null) { input.classList.add('bad'); return; }
    input.dataset.done = '1';
    // Left as it was: nothing to save, and a balanced plan's day must not get pinned by just looking.
    if (min !== (state.planned[planner.selected]?.[input.dataset.plan] || 0)) {
      setByHand(planner.selected, input.dataset.plan, min); // up to 12 h; 0 takes the plan off the day
      save();
    }
  } else input.dataset.done = '1';
  renderAfterPress();
}

// The box loses focus as soon as the mouse goes down somewhere else. Redrawing right then would remove the
// button being clicked before the click reaches it, so the redraw waits until the mouse is up.
let mousePressed = false;
function renderAfterPress() {
  if (!mousePressed) return renderPlanner();
  planner.stale = true;
  document.addEventListener('mouseup', () => setTimeout(() => {
    if (planner.stale) renderPlanner(); // unless the click already redrew
  }), { once: true });
}

// What was studied for a plan on a day (nothing to show for days still ahead).
function dayStudiedText(plan, k) {
  if (k > todayKey()) return '';
  const min = planStudiedOn(plan, k);
  return min >= 1 ? `${fmtShort(min)} studied` : 'not studied';
}
function daySummaryExtra(k, items) {
  if (k > todayKey()) return '';
  return ` · Studied <b>${fmtShort(items.reduce((a, x) => a + planStudiedOn(x.plan, k), 0))}</b>`;
}

function renderPlanner() {
  planner.stale = false;
  planner.selected ??= todayKey();
  if (!planner.month) {
    const d = parseKey(planner.selected);
    planner.month = { year: d.getFullYear(), month: d.getMonth() };
  }
  $('autoFillStatus').textContent = ''; // only right after Auto-fill
  renderPlanList();
  renderCalendar();
  renderDayPanel();
}

function selectDay(k) {
  planner.selected = k;
  const d = parseKey(k);
  planner.month = { year: d.getFullYear(), month: d.getMonth() };
  renderPlanner();
}

function moveMonth(step) {
  const m = planner.month.month + step;
  planner.month = { year: planner.month.year + Math.floor(m / 12), month: ((m % 12) + 12) % 12 };
  renderCalendar();
}

// ---- "Today's plan" card on the start screen ----
// Plans of hidden subjects are left out, because a hidden subject can't be picked to study, and so are plans
// that are already done.
function todaysPlans() {
  const today = todayKey();
  return plannedOn(today).filter(({ plan }) => plan.deadline >= today && !planDone(plan)
    && subjectById(plan.subjectId) && !subjectById(plan.subjectId).hidden);
}

// Minutes still to do today for a plan: what was planned minus what's already studied toward it.
// Once today's time is all done, the full planned time is offered again (for an extra session).
function todayRemaining(plan, min) {
  const left = Math.round(min - planStudiedOn(plan, todayKey()));
  return left > 0 ? left : min;
}

function renderTodayPlan() {
  const items = todaysPlans(), today = todayKey();
  $('todayPlanCard').hidden = !items.length;
  const total = state.settings.hours * 60 + state.settings.minutes;
  const el = $('todayPlanList');
  el.innerHTML = '';
  for (const { plan, min } of items) {
    const done = planStudiedOn(plan, today), color = subjectColor(plan.subjectId);
    const row = document.createElement('button');
    // Highlighted while the start screen is set to exactly this plan.
    const left = todayRemaining(plan, min);
    const picked = currentPlanId() === plan.id && total === left;
    row.className = 'tp-row' + (picked ? ' selected' : '');
    row.dataset.plan = plan.id;
    row.style.setProperty('--c', color);
    row.setAttribute('aria-pressed', picked);
    row.innerHTML = `<span class="dot" style="background:${color}"></span><span class="tp-name">${escapeHtml(plan.name)}</span>` +
      `<span class="tp-time">${fmtMinutes(left)}</span><span class="tp-done">${done >= 1 ? `${fmtShort(done)} done` : 'not started'}</span>`;
    const { behind, daysLeft } = planNudge(plan, today);
    const nudge = document.createElement('span');
    nudge.className = 'tp-nudge' + (behind ? ' behind' : '');
    nudge.textContent = `${behind ? `behind by ${fmtMinutes(behind)} · ` : ''}${fmtDaysLeft(daysLeft)}`;
    row.appendChild(nudge);
    el.appendChild(row);
  }
}

// Fills in the start screen for a plan: its time for today, its subject, and the plan the session counts toward.
function pickTodayPlan(id) {
  const item = todaysPlans().find((x) => x.plan.id === id);
  if (!item) return;
  const left = todayRemaining(item.plan, item.min);
  $('hours').value = Math.floor(left / 60);
  $('minutes').value = left % 60;
  state.settings.subjectId = item.plan.subjectId;
  state.settings.planId = item.plan.id;
  updatePreview(); // saves, and redraws this card
  renderSubjectPicker();
}

// ---- "Counts toward" on the start screen ----
// Shown when the picked subject has plans: one of them is picked automatically, and you can change it or
// pick "No plan" (then the session still counts in your stats, just not toward a plan).
function renderPlanPick() {
  const plans = activePlans(currentSubjectId());
  $('planPick').hidden = !plans.length;
  renderTopicOffer();
  const el = $('planOptions');
  el.innerHTML = '';
  if (!plans.length) return;
  const chosen = currentPlanId(), auto = state.settings.planId == null;
  for (const p of [...plans, null]) {
    const label = document.createElement('label');
    label.className = 'check';
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'planPick';
    radio.value = p ? p.id : 'none';
    radio.checked = (p ? p.id : null) === chosen;
    const text = document.createElement('span');
    text.className = 'pp-name';
    text.textContent = p ? p.name : 'No plan';
    const meta = document.createElement('span');
    meta.className = 'tile-sub';
    meta.textContent = p ? `${p.type} · due ${fmtDayShort(p.deadline)}${auto && p.id === chosen ? ' · picked for you' : ''}${planDone(p) ? ' · Done' : ''}`
      : 'counts in your stats only';
    label.append(radio, text, meta);
    el.appendChild(label);
  }
}

// ---- New plan / Edit plan popup ----
// One popup for both: openPlanForm() starts a new plan, openPlanForm(plan) edits that one.

// Why a plan's subject can't be changed, or '' if it can. Past sessions are saved under the subject, and a
// running session counts toward the plan, so the plan keeps it once it has study time.
function planSubjectLock(plan) {
  if (!plan) return '';
  if (state.session?.planId === plan.id) return 'Locked while a session counts toward this plan';
  return planStudied(plan) > 0 ? 'Locked: this plan already has study time' : '';
}

function renderPlanFormChoices() {
  document.querySelectorAll('#planType button').forEach((b) => {
    b.classList.toggle('active', b.dataset.type === planFormType);
    b.setAttribute('aria-checked', b.dataset.type === planFormType);
  });
  const el = $('planSubjects'), subjects = state.subjects.filter((s) => !s.hidden), lock = planSubjectLock(planById(planEditing));
  el.innerHTML = subjects.length ? ''
    : '<span class="summary">Add a subject on the start screen first: every plan belongs to a subject.</span>';
  for (const s of subjects) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'chip' + (s.id === planFormSubject ? ' selected' : '');
    chip.dataset.subject = s.id;
    chip.style.setProperty('--chip-color', subjectColor(s.id));
    chip.setAttribute('aria-pressed', s.id === planFormSubject);
    chip.innerHTML = `<span class="dot" style="background:${subjectColor(s.id)}"></span>`;
    chip.append(s.name);
    if (lock && s.id !== planFormSubject) { chip.disabled = true; chip.title = lock; }
    el.appendChild(chip);
  }
}

// Weekends only matter for balanced plans, so that box is off-limits while "balanced" is unticked.
function syncPlanWeekends() {
  const auto = $('planAutoFill').checked;
  $('planWeekends').disabled = !auto;
  $('planWeekendsHint').hidden = auto;
}

// Time you set by hand after a new, earlier deadline: what moving the deadline would remove. Balanced days
// that aren't pinned don't count, because they're balanced again.
function planDeadlineLoss(plan, deadline, today = todayKey(), planned = state.planned) {
  if (!plan || !/^\d{4}-\d{2}-\d{2}$/.test(deadline) || deadline >= plan.deadline) return 0;
  return Object.entries(planned).reduce((a, [k, day]) =>
    a + (k > deadline && k >= today && day[plan.id] && (!plan.auto || isPinned(plan, k)) ? day[plan.id] : 0), 0);
}
function syncPlanDeadlineHint() {
  const lost = planDeadlineLoss(planById(planEditing), $('planDeadline').value);
  $('planDeadlineHint').hidden = !lost;
  if (lost) $('planDeadlineHint').textContent = `${fmtShort(lost)} you planned after this date will be removed.`;
}

function openPlanForm(plan = null, focusId = 'planName') {
  planEditing = plan ? plan.id : null;
  planFormType = plan ? plan.type : 'Exam';
  planFormSubject = plan ? plan.subjectId : null;
  $('planFormTitle').textContent = plan ? 'Edit plan' : 'New plan';
  $('planSubmit').textContent = plan ? 'Save changes' : 'Save plan';
  $('planName').value = plan ? plan.name : '';
  $('planDeadline').min = plan ? '' : todayKey(); // an expired plan keeps its date until you move it
  $('planDeadline').value = plan ? plan.deadline : keyAdd(todayKey(), 14);
  $('planHours').value = plan ? plan.needMin / 60 : 10;
  $('planAutoFill').checked = plan ? !!plan.auto : true;
  $('planWeekends').checked = plan ? !!plan.weekends : false;
  $('planError').textContent = '';
  syncPlanWeekends();
  syncPlanDeadlineHint();
  renderPlanFormChoices();
  planFormTopics = (plan?.topics || []).map((t) => ({ ...t }));
  $('planTopicNew').value = '';
  renderPlanFormTopics();
  $('planDialog').showModal();
  $(focusId).focus();
}

function renderPlanFormTopics() {
  const ul = $('planTopics');
  ul.innerHTML = '';
  for (const t of planFormTopics) {
    const li = document.createElement('li');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = !!t.done;
    cb.setAttribute('aria-label', `Done: ${t.text}`);
    cb.addEventListener('change', () => { t.done = cb.checked; });
    const input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 80;
    input.value = t.text;
    input.setAttribute('aria-label', 'Topic name');
    input.addEventListener('input', () => { t.text = input.value; });
    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = '✕';
    del.title = 'Remove topic';
    del.setAttribute('aria-label', `Remove ${t.text}`);
    del.addEventListener('click', () => {
      planFormTopics = planFormTopics.filter((x) => x !== t);
      renderPlanFormTopics();
    });
    li.append(cb, input, del);
    ul.appendChild(li);
  }
}

// Moves what's typed in the "new topic" box into the list.
function addFormTopic() {
  const text = $('planTopicNew').value.trim();
  if (!text) return;
  planFormTopics.push({ id: newTopicId(), text, done: false });
  $('planTopicNew').value = '';
  renderPlanFormTopics();
}

// A pasted list (a syllabus, say) becomes one topic per line, without its bullets or numbering.
function pasteTopics(e) {
  const text = e.clipboardData?.getData('text') || '';
  if (!text.trim().includes('\n')) return; // a single line pastes into the box as usual
  e.preventDefault();
  for (const line of text.split('\n')) {
    const name = line.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, '').slice(0, 80).trim();
    if (name) planFormTopics.push({ id: newTopicId(), text: name, done: false });
  }
  renderPlanFormTopics();
}

// Takes out what a plan has planned after a new, earlier deadline, and the days pinned after it.
function dropPlanAfter(plan, deadline) {
  for (const [k, day] of Object.entries(state.planned)) {
    if (k > deadline && plan.id in day) {
      delete day[plan.id];
      if (!Object.keys(day).length) delete state.planned[k];
    }
  }
  plan.pinned = (plan.pinned || []).filter((k) => k <= deadline);
}

const MAX_DEADLINE = '2099-12-31';

function savePlanForm(e) {
  e.preventDefault();
  const name = $('planName').value.trim(), deadline = $('planDeadline').value;
  const hours = parseFloat($('planHours').value), today = todayKey();
  const cur = planById(planEditing), studied = cur ? planStudied(cur) : 0;
  const error = !name ? 'Give the plan a name.'
    : !planFormSubject ? 'Pick the subject this plan is for.'
    : !/^\d{4}-\d{2}-\d{2}$/.test(deadline) || (deadline < today && !(cur && deadline === cur.deadline)) ? 'The deadline can’t be before today.'
    : deadline > MAX_DEADLINE ? 'That deadline is too far away.'
    : !(hours > 0 && hours <= 500) ? 'Hours needed must be more than 0 and at most 500.'
    : cur && Math.round(hours * 60) < studied ? `You’ve already studied ${fmtShort(studied)} on this plan, so the hours needed can’t be lower.`
    : '';
  $('planError').textContent = error;
  if (error) return;
  const plan = cur || { id: `p${Date.now()}`, created: today };
  if (cur && deadline < cur.deadline) dropPlanAfter(cur, deadline);
  Object.assign(plan, { name, type: planFormType, subjectId: planFormSubject, deadline, needMin: Math.round(hours * 60) });
  if ($('planWeekends').checked && $('planAutoFill').checked) plan.weekends = true; else delete plan.weekends;
  if ($('planAutoFill').checked) {
    pinSetByHand(plan, today); // turning balancing on keeps the days you already set
    plan.auto = true;
  } else { // the days stay as they are, now planned by hand
    if (plan.auto) plan.wasAuto = true; // those days repeat moved hours, so they can't be added up
    delete plan.auto; delete plan.pinned;
  }
  addFormTopic(); // a topic typed but not added yet
  const topics = planFormTopics.map((t) => ({ ...t, text: t.text.trim() })).filter((t) => t.text);
  if (topics.length) plan.topics = topics; else delete plan.topics;
  syncTopicTasks(plan);
  if (!cur) state.plans.push(plan);
  if (plan.auto) rebalancePlan(plan);
  save();
  $('planDialog').close();
  planner.focus = plan.id;
  renderPlanner();
  renderTodayPlan();
  renderPlanPick();
  renderTasks();
}

function initPlanner() {
  $('planBtn').addEventListener('click', () => show('planner'));
  $('topicOffer').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    addTopicTasks(b.dataset.topic ? [b.dataset.topic] : topicsToOffer().topics.map((t) => t.id));
  });
  $('planOptions').addEventListener('change', (e) => {
    if (e.target.name !== 'planPick') return;
    state.settings.planId = e.target.value; // a plan id, or 'none'
    save();
    renderPlanPick();
    renderTodayPlan();
  });
  $('todayPlanList').addEventListener('click', (e) => {
    const row = e.target.closest('[data-plan]');
    if (row) pickTodayPlan(row.dataset.plan);
  });
  $('plannerBack').addEventListener('click', () => show('setup'));
  $('newPlanBtn').addEventListener('click', () => openPlanForm());
  $('planAutoFill').addEventListener('change', syncPlanWeekends);
  $('planDeadline').addEventListener('input', syncPlanDeadlineHint);
  $('planDialog').addEventListener('close', () => { planEditing = null; });
  $('planList').addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (act) {
      const plan = planById(act.dataset.id);
      if (act.dataset.act === 'showAll') { planner.finishedAll = !planner.finishedAll; renderPlanner(); }
      else if (act.dataset.act === 'clearFinished') clearFinishedFlow();
      else if (!plan) return;
      else if (act.dataset.act === 'edit') openPlanForm(plan);
      else if (act.dataset.act === 'more') openPlanForm(plan, 'planHours');
      else if (act.dataset.act === 'extend') openPlanForm(plan, 'planDeadline');
      else if (act.dataset.act === 'delete') deletePlanFlow(plan.id);
      return;
    }
    const card = e.target.closest('[data-plan]');
    if (!card) return;
    planner.focus = planner.focus === card.dataset.plan ? null : card.dataset.plan; // click again to clear
    renderPlanner();
  });
  $('calendar').addEventListener('click', (e) => {
    const cell = e.target.closest('[data-day]');
    if (cell) selectDay(cell.dataset.day);
  });
  $('calPrev').addEventListener('click', () => moveMonth(-1));
  $('calNext').addEventListener('click', () => moveMonth(1));
  $('calToday').addEventListener('click', () => selectDay(todayKey()));
  document.addEventListener('mousedown', () => { mousePressed = true; }, true);
  document.addEventListener('mouseup', () => { mousePressed = false; }, true);
  $('dayPanel').addEventListener('keydown', (e) => {
    if (!e.target.matches('.d-time-input')) return;
    if (e.key === 'Enter') { e.preventDefault(); finishTimeEdit(e.target, true); }
    if (e.key === 'Escape') finishTimeEdit(e.target, false);
  });
  // Clicking somewhere else saves what you typed, if it makes sense; otherwise the old time stays.
  $('dayPanel').addEventListener('focusout', (e) => {
    if (e.target.matches('.d-time-input')) finishTimeEdit(e.target, parseDuration(e.target.value) != null);
  });
  $('dayPanel').addEventListener('click', (e) => {
    const k = planner.selected;
    const edit = e.target.closest('[data-edit]');
    if (edit) return startTimeEdit(edit);
    const step = e.target.closest('[data-step]'), unpin = e.target.closest('[data-unpin]');
    if (step) {
      const cur = state.planned[k]?.[step.dataset.plan] || 0;
      setByHand(k, step.dataset.plan, cur + Number(step.dataset.step));
    } else if (unpin) {
      const plan = planById(unpin.dataset.unpin);
      unpinDay(plan, k); // back to adjusting by itself
      rebalancePlan(plan);
    } else if (e.target.closest('#copyDayBtn')) {
      const next = copyDayToNext(k);
      save();
      return selectDay(next); // show the day it was copied to
    } else if (e.target.closest('#dayOffBtn')) {
      setDayOff(k, !isDayOff(k));
    } else if (e.target.closest('#clearDayBtn')) {
      if (hasManualTime(k)) resetDay(k);
      else planner.resetNote = true; // nothing to reset: say so
    } else return;
    save();
    renderPlanner();
    planner.resetNote = false;
  });
  $('dayPanel').addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'dayAdd' && t.value) {
      setByHand(planner.selected, t.value, 60); // starts at 1 h; type the time or use − / +
    } else return;
    save();
    renderPlanner();
  });
  $('autoFillBtn').addEventListener('click', () => {
    const today = todayKey(), active = state.plans.filter((p) => p.deadline >= today);
    for (const p of active) {
      pinSetByHand(p, today); // the days you planned by hand stay
      p.auto = true; // from now on it keeps itself balanced
      rebalancePlan(p);
    }
    save();
    renderPlanner();
    const short = active.filter((p) => planMissing(p, today) > 0).length;
    $('autoFillStatus').textContent = !short
      ? 'Done: the missing hours are spread over the days left, and they’ll keep adjusting as you change days.'
      : `${short} plan${short === 1 ? ' doesn’t' : 's don’t'} fit in the days left (12 h a day at most, weekdays only). ` +
        'Unpin some days (📌), or plan weekends yourself.';
  });

  $('planType').addEventListener('click', (e) => {
    const b = e.target.closest('[data-type]');
    if (!b) return;
    planFormType = b.dataset.type;
    renderPlanFormChoices();
  });
  $('planSubjects').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-subject]');
    if (!chip || chip.disabled) return;
    planFormSubject = chip.dataset.subject;
    renderPlanFormChoices();
  });
  $('planCancel').addEventListener('click', () => $('planDialog').close());
  $('planTopicAdd').addEventListener('click', addFormTopic);
  $('planTopicNew').addEventListener('paste', pasteTopics);
  $('planTopicNew').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // Enter here adds the topic; it doesn't save the plan
    addFormTopic();
  });
  $('planForm').addEventListener('submit', savePlanForm);
  closeOnBackdropClick($('planDialog'));
  // Days off that have passed are no use any more. A new day may have gone by since the app was last open:
  // move any missed time to the days left.
  state.daysOff = state.daysOff.filter((k) => k >= todayKey());
  if (rebalanceAll()) renderTodayPlan();
}

// ---------- Settings ----------

// 'system' follows Windows' light/dark mode for apps; 'light' and 'dark' force one.
function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
}

let settingsReturn = 'setup'; // the screen Back goes to
function openSettings() {
  const from = currentScreen();
  if (from !== 'settings') settingsReturn = from;
  show('settings');
}

function renderSettings() {
  document.querySelectorAll('#themeChoice button').forEach((b) => {
    const on = b.dataset.theme === state.settings.theme;
    b.classList.toggle('active', on);
    b.setAttribute('aria-checked', on);
  });
  renderSubjectEdit();
  $('autoStartFocusSettings').checked = state.settings.autoStartFocus;
  $('goalInput').value = state.settings.dailyGoal;
  $('undoImportBtn').hidden = !localStorage.getItem(BEFORE_IMPORT_KEY);
  renderReminder();
}

function renderReminder() {
  const { mode, time } = state.settings.reminder;
  $('reminderMode').value = mode;
  $('reminderTime').value = time;
  $('reminderTimeRow').hidden = mode !== 'time';
}

function initReminder() {
  $('reminderMode').addEventListener('change', () => {
    state.settings.reminder.mode = $('reminderMode').value;
    save();
    renderReminder();
    if (state.settings.reminder.mode !== 'off') requestNotificationPermission();
    if (state.settings.reminder.mode === 'time') checkReminder();
  });
  $('reminderTime').addEventListener('change', () => {
    if ($('reminderTime').value) state.settings.reminder.time = $('reminderTime').value;
    save();
    renderReminder();
    if (state.settings.reminder.mode === 'time') checkReminder();
  });
  renderReminder();
  checkReminder(); // at start, or a chosen time already gone by
  // A chosen time can arrive while the app is open. ('start' only means when it starts.)
  setInterval(() => { if (state.settings.reminder.mode === 'time') checkReminder(); }, 30000);
}

function initSettings() {
  $('settingsBtn').addEventListener('click', openSettings);
  $('settingsBack').addEventListener('click', () => show(settingsReturn));

  document.querySelectorAll('#themeChoice button').forEach((b) => {
    b.addEventListener('click', () => {
      state.settings.theme = b.dataset.theme;
      save();
      applyTheme(state.settings.theme);
      renderSettings();
    });
  });

  $('settingsSubjectForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = $('settingsSubjectName').value.trim();
    if (!name) return $('settingsSubjectName').focus();
    const existing = state.subjects.find((x) => !x.deleted && x.name.toLowerCase() === name.toLowerCase());
    if (existing) existing.hidden = false; // same name: show it again instead of adding a duplicate
    else state.subjects.push({ id: `s${Date.now()}`, name, color: nextFreeColor(), hidden: false });
    save();
    $('settingsSubjectName').value = '';
    renderSubjectEdit();
  });

  // Same setting as the tick box in Block settings on the start screen; keep both in step.
  $('autoStartFocusSettings').addEventListener('change', () => {
    state.settings.autoStartFocus = $('autoStartFocusSettings').checked;
    $('autoStartFocus').checked = state.settings.autoStartFocus;
    save();
  });

  $('resetStatsBtn').addEventListener('click', async () => {
    const reset = await askConfirm({
      title: 'Reset all stats?',
      text: 'This deletes your study history, streak, level, session count and achievements. ' +
        'Your tasks and settings stay. This can’t be undone.',
      yes: 'Reset stats',
      no: 'Cancel',
    });
    if (!reset) return;
    state.history = {};
    state.planHistory = {}; // plans and planned hours stay; the time studied for them starts again
    state.progressSince = todayKey(); // so the past planned days don't all count as missed
    state.sessionCount = 0;
    state.sessionLog = [];
    state.achievements = {};
    state.records = { tasksDone: 0, earlyStarts: 0, lateStarts: 0, longestSessionMs: 0 };
    if (state.session) { // a running session starts counting from now
      state.session.focusedMs = 0;
      delete state.session.stretches;
      delete state.session.lastStudied;
    }
    save();
  });
  $('goalInput').addEventListener('change', () => {
    const v = parseInt($('goalInput').value, 10);
    state.settings.dailyGoal = Number.isFinite(v) ? Math.min(720, Math.max(5, v)) : 60;
    $('goalInput').value = state.settings.dailyGoal;
    save();
    if (!state.session) checkAchievements(); // a lower goal can complete "Goal getter" right away
  });
}

// ---------- Export and import ----------

const BACKUP_VERSION = 1;

// The whole saved data as the text of a backup file.
function makeBackup() {
  return JSON.stringify({ app: 'study-timer', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data: state }, null, 2);
}

// What each part of a backup has to look like. The app puts ids, colours and types into its HTML and keys its
// data by them, so a file that was edited or isn't ours must not get through.
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const isDay = (v) => isText(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isDeadline = (v) => isDay(v) && v <= MAX_DEADLINE; // balancing walks every day up to it
const isId = (v) => isText(v) && /^[\w.-]{1,60}$/.test(v) && !(v in {}); // not "__proto__" and friends
const maybe = (check) => (v) => v === undefined || v === null || check(v);
const isBool = (v) => typeof v === 'boolean';
const listOf = (check) => (v) => Array.isArray(v) && v.every(check);
const mapOf = (keyCheck, check) => (v) => isObj(v) && Object.entries(v).every(([k, x]) => keyCheck(k) && check(x));
const shape = (fields) => (v) => isObj(v) && Object.entries(fields).every(([k, check]) => check(v[k]));

const BACKUP_PARTS = {
  settings: shape({
    hours: maybe(isNum), minutes: maybe(isNum), focusLen: maybe(isNum), shortLen: maybe(isNum), longLen: maybe(isNum),
    longEvery: maybe(isNum), dailyGoal: maybe(isNum), noBreaks: maybe(isBool), autoStartFocus: maybe(isBool),
    theme: maybe(isText), subjectId: maybe(isId), planId: maybe(isId),
    sound: maybe(shape({ chime: maybe(isText), volume: maybe(isNum), muted: maybe(isBool) })),
    reminder: maybe(shape({ mode: (v) => ['off', 'start', 'time'].includes(v), time: (v) => isText(v) && /^\d{2}:\d{2}$/.test(v) })),
  }),
  reminderShown: maybe(isDay),
  tasks: listOf(shape({
    id: (v) => isNum(v) || isId(v), text: isText, done: maybe(isBool), planId: maybe(isId), topicId: maybe(isId),
  })),
  history: maybe(mapOf(isDay, (v) => isNum(v) || mapOf(isId, isNum)(v))), // a plain number in old versions
  sessionCount: maybe(isNum),
  sessionLog: maybe(listOf(isDay)),
  subjects: maybe(listOf(shape({ id: isId, name: isText, color: (v) => Number.isInteger(v) && v >= 0 && v < SUBJECT_COLORS }))),
  achievements: maybe(mapOf(isId, isText)),
  records: maybe(mapOf(isId, isNum)),
  plans: maybe(listOf(shape({
    id: isId, name: isText, type: (v) => v === 'Exam' || v === 'Project', subjectId: isId,
    created: isDay, deadline: isDeadline, needMin: isNum, pinned: maybe(listOf(isDay)),
    topics: maybe(listOf(shape({ id: isId, text: isText, done: maybe(isBool) }))),
  }))),
  daysOff: maybe(listOf(isDay)),
  progressSince: maybe(isDay),
  planned: maybe(mapOf(isDay, mapOf(isId, isNum))),
  planHistory: maybe(mapOf(isDay, mapOf(isId, isNum))),
};

// Reads a backup file: { data } ready to be saved, or { error } saying why it can't be used.
function parseBackup(text) {
  let file;
  try { file = JSON.parse(text); } catch { file = null; }
  if (!isObj(file) || file.app !== 'study-timer' || !isObj(file.data)) return { error: 'That file isn’t a Study Timer backup.' };
  if (file.version !== BACKUP_VERSION) return { error: 'That backup was made by a newer version of Study Timer. Update the app first.' };
  const bad = Object.keys(BACKUP_PARTS).filter((part) => !BACKUP_PARTS[part](file.data[part]));
  if (bad.length) return { error: `That backup is damaged (${bad.join(', ')}), so nothing was changed.` };
  return { data: { ...file.data, session: null } }; // a session from another time can't be picked up again
}

function dataStatus(text) { $('dataStatus').textContent = text; }
function reloadApp() { location.reload(); } // starts again from the saved data, running the usual upgrades

async function exportData() {
  const name = `study-timer-backup-${todayKey()}.json`;
  if (window.desktop) {
    try {
      if (await window.desktop.saveBackup(makeBackup(), name)) dataStatus('Data exported.');
    } catch { dataStatus('Couldn’t save the file.'); }
  } else {
    const a = document.createElement('a');
    a.href = `data:application/json;charset=utf-8,${encodeURIComponent(makeBackup())}`;
    a.download = name;
    a.click();
  }
}

// Replaces everything with the backup's data, after asking. The data replaced stays in storage, just in case.
async function restoreBackup(text) {
  const { data, error } = parseBackup(text);
  if (error) return dataStatus(error);
  const count = (list, word) => `${(list || []).length} ${word}${(list || []).length === 1 ? '' : 's'}`;
  const undoCopy = localStorage.getItem(BEFORE_IMPORT_KEY)
    ? ' “Undo last import” still holds the data from before an earlier import. This replaces that copy, so ' +
      'bring it back and export it first if you need it.' : '';
  const ok = await askConfirm({
    title: 'Replace your data with this backup?',
    text: `The backup has ${count(data.subjects?.filter((s) => !s.deleted), 'subject')}, ${count(data.plans, 'plan')} and ` +
      `${count(data.sessionLog, 'completed session')}. Everything in the app now is replaced by it.${undoCopy}`,
    yes: 'Replace my data',
    no: 'Cancel',
  });
  if (ok) replaceData(JSON.stringify(data));
}

const BEFORE_IMPORT_KEY = `${STORAGE_KEY}-before-import`;

// Saves new data over the current one, keeping the current one for "Undo last import", and starts again.
function replaceData(json) {
  if (state.session) return dataStatus('Finish your session first.');
  try {
    const current = localStorage.getItem(STORAGE_KEY);
    if (current) localStorage.setItem(BEFORE_IMPORT_KEY, current);
    localStorage.setItem(STORAGE_KEY, json);
  } catch { return dataStatus('Couldn’t save that data, so nothing was changed.'); }
  reloadApp();
}

async function undoImport() {
  if (state.session) return dataStatus('Finish your session first.');
  const before = localStorage.getItem(BEFORE_IMPORT_KEY);
  if (!before) return;
  const ok = await askConfirm({
    title: 'Undo the last import?',
    text: 'The data you had before it comes back, and replaces everything in the app now. You can undo this the same way.',
    yes: 'Bring my old data back',
    no: 'Cancel',
  });
  if (ok) replaceData(before);
}

function initData() {
  $('exportDataBtn').addEventListener('click', exportData);
  $('undoImportBtn').addEventListener('click', undoImport);
  $('importDataBtn').addEventListener('click', async () => {
    dataStatus('');
    if (state.session) return dataStatus('Finish your session before importing.');
    if (!window.desktop) return $('importFile').click();
    try {
      const file = await window.desktop.openBackup();
      if (file?.error) dataStatus(file.error);
      else if (file) restoreBackup(file.text);
    } catch { dataStatus('Couldn’t open the file.'); }
  });
  $('importFile').addEventListener('change', async () => {
    const [file] = $('importFile').files;
    $('importFile').value = ''; // so choosing the same file again counts
    if (file) restoreBackup(await file.text());
  });
}

// ---------- A new day ----------

// The app can stay open past midnight; coming back to it, the screen has to move to the new day.
let shownDay = todayKey();
function refreshDay() {
  if (todayKey() === shownDay) return;
  shownDay = todayKey();
  state.daysOff = state.daysOff.filter((k) => k >= shownDay);
  rebalanceAll(); // missed time moves to the days left
  save();
  renderTodayCard();
  renderTodayPlan();
  renderPlanPick();
  const screen = currentScreen();
  if (screen === 'planner') renderPlanner();
  if (screen === 'stats') renderStats();
}

// ---------- Boot ----------

applyTheme(state.settings.theme);
if (unreadable) {
  $('dataNoticeText').textContent = 'Your saved data couldn’t be read. ' + (unreadable.copy
    ? `The app has started empty, and a copy of the old data was kept in its storage as “${unreadable.copy}”.`
    : 'A copy couldn’t be made either, so the old data has been left as it is and nothing you do now will be saved.');
  $('dataNotice').hidden = false;
  $('dataNoticeOk').addEventListener('click', () => { $('dataNotice').hidden = true; });
}
bindTaskForm('taskForm', 'taskInput');
bindTaskForm('taskFormLive', 'taskInputLive');
initSetup();
initSubjects();
initSession();
initStats();
initPlanner();
initShare();
initSettings();
initData();
initReminder();
initSound();
renderTasks();
renderTodayCard();
window.addEventListener('focus', refreshDay);
document.addEventListener('visibilitychange', refreshDay);
// Give badges you already qualify for without announcing them (e.g. the first run after updating).
// If a session is being resumed, they wait so its done screen can announce them.
if (!state.session) checkAchievements();
// A session saved while the app wasn't running (crash, battery died): stop the clock where the
// app last was, so time spent with the app closed isn't counted as study. It reopens paused.
function freezeStaleSession(staleMs = 30000) {
  const s = state.session;
  if (s.pausedRemaining != null || !s.lastSeen || Date.now() - s.lastSeen < staleMs) return;
  while (s.lastSeen >= s.endsAt && s.index < s.blocks.length - 1) {
    creditFocus(s.blocks[s.index].min * 60000);
    s.index++;
    s.endsAt += s.blocks[s.index].min * 60000;
  }
  s.pausedRemaining = Math.max(0, s.endsAt - s.lastSeen);
  markPaused(s.lastSeen);
  save();
}

if (state.session) {
  freezeStaleSession();
  unlockAudio();
  runSession(); // resume a session that was open when the app closed
}
