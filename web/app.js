'use strict';

const byId = id => document.getElementById(id);
const text = byId('text');
let state;
let busy = false;
let edited = false;

function storeName(id) {
  const index = state.stores.indexOf(id);
  return index < 0 ? 'New canister' : 'Canister ' + (index + 1);
}

function showNotes(readId) {
  const list = byId('notes');
  const savedScroll = list.scrollTop;
  list.replaceChildren();
  if (!state.notes.length) list.textContent = 'No notes yet.';
  for (const {id, home} of [...state.notes].sort((a, b) => b.id - a.id)) {
    const row = byId('note').content.cloneNode(true);
    row.querySelector('strong').textContent = 'Note ' + id;
    row.querySelector('.home').textContent = storeName(home);
    row.querySelector('code').textContent = home;
    const read = row.querySelector('button');
    read.setAttribute('aria-label', 'Read note ' + id);
    read.addEventListener('click', () => run('read', {id}));
    if (readId === id) {
      const output = row.querySelector('output');
      output.textContent = state.result;
      output.hidden = false;
    }
    list.append(row);
    if (readId === id) {
      list.scrollTop = savedScroll;
      read.focus({preventScroll: true});
      read.closest('.note').scrollIntoView({block: 'nearest'});
    }
  }
}

function available(w) {
  return w.mode === 'active' && w.reserved < state.capacity;
}

function space() {
  if (!state) return 0;
  if (!state.writers.length) return state.writer && !state.pending ? state.remaining : 0;
  const free = state.writers.filter(available).reduce((n, w) => n + state.capacity - w.reserved, 0);
  return Math.min(free, state.remaining);
}

function showWriters() {
  const {writers, notes, generation, capacity, pending, held} = state;
  const multi = writers.length > 0;
  byId('multi').hidden = byId('multi-help').hidden = multi;
  byId('multi').disabled = !state.writer || !!pending;
  byId('pool').hidden = !multi;
  if (!multi) return;
  byId('batch').disabled = held || space() < 12;
  byId('pool-summary').textContent = space() + ' slots available for new notes · ' +
    capacity + ' slots per writer · ' + state.remaining + ' IDs left in this session';
  byId('distribution').replaceChildren(...writers.map(w => {
    const name = storeName(w.target);
    const row = byId('member').content.cloneNode(true);
    const active = w.mode === 'active';
    const full = w.reserved >= capacity;
    const count = notes.filter(n => n.home === w.target).length;
    row.querySelector('strong').textContent = name;
    row.querySelector('code').textContent = w.target;
    row.querySelector('.member').classList.toggle('inactive', !available(w));
    row.querySelector('.mode').textContent = !active ? (w.mode === 'failed' ? 'Check failed' : 'Drained')
      : full ? 'Full' : w.cooldown ? 'Deprioritised' : 'Active';
    row.querySelector('.load span').textContent = count + (count === 1 ? ' note' : ' notes') +
      ' · ' + w.reserved + '/' + capacity + ' slots used' + (w.pending ? ' · ' + w.pending + ' pending' : '');
    const bar = row.querySelector('progress');
    bar.setAttribute('aria-label', name + ' slots used');
    bar.max = capacity;
    bar.value = w.reserved;
    const button = row.querySelector('button');
    button.textContent = active ? 'Drain' : 'Rejoin';
    button.setAttribute('aria-label', button.textContent + ' ' + name);
    button.disabled = !!pending || (active ? !writers.some(other => other !== w && available(other))
      : full || w.pending > 0);
    button.addEventListener('click', () => run(active ? 'drain' : 'rejoin', {target: w.target, generation}));
    return row;
  }));
}

function render(readId) {
  const {held, generation, stores, notes, writer, pending, prepared} = state;
  const limit = stores.length >= 6;
  const multi = state.writers.length > 0;
  const ready = state.writers.filter(available).length;
  const current = writer ? storeName(writer) : 'No writer';
  byId('held').hidden = !held;
  const toggle = byId('maintenance');
  toggle.querySelector('span').textContent = held ? 'Reopen writes' : 'Pause writes';
  byId('pause-icon').setAttribute('d', held ? 'M7 5l11 7-11 7z' : 'M8 6v12m8-12v12');
  toggle.disabled = held && ((!writer && !ready) || !!pending);
  byId('writer-label').textContent = multi ? 'Multi-writer · Experimental' : held ? 'Selected writer · Paused' : 'Active writer';
  byId('generation').textContent = 'Generation ' + generation;
  byId('writer').textContent = multi ? ready + (ready === 1 ? ' eligible writer' : ' eligible writers') : current;
  byId('writer-id').textContent = multi ? 'New canisters join the pool after verification.' : writer || '';
  const count = notes.filter(note => note.home === writer).length;
  byId('writer-info').textContent = (multi ? notes.length + ' saved in total' : count + (count === 1 ? ' note here' : ' notes here'))
    + ' · ' + stores.length + ' of 6 canisters connected';

  const connect = byId('connect');
  byId('stage').textContent = pending ? 'Connection pending' : prepared ? 'Prepared target' : 'Local expansion';
  byId('target').textContent = pending ? 'Finish the connection'
    : prepared ? 'Canister ' + (stores.length + 1)
    : limit ? 'Demo limit reached' : 'Add another canister';
  byId('target-id').textContent = pending || prepared || (limit
    ? 'Restart the demo to start over.'
    : 'Prepare an empty, funded canister on PocketIC.');
  connect.hidden = !pending && !prepared && limit;
  connect.disabled = false;
  connect.querySelector('span').textContent = pending ? 'Resume checks'
    : prepared ? 'Connect canister' : 'Prepare canister';

  byId('destination').textContent = pending && held ? 'Select Resume checks before reopening writes.'
    : held ? 'Writes are paused.'
    : !state.remaining ? 'Session limit reached. Restart to try again.'
    : multi ? (ready ? 'The coordinator chooses an eligible writer.' : 'Rejoin a writer or connect a new canister.')
    : pending ? 'Finish the connection before writing.'
    : writer ? 'This will go to ' + current + '.' : 'Connect a canister first.';
  if (!edited) text.value = 'Sample note ' + (notes.length + 1);
  byId('write').disabled = held || !space() || !text.value.trim();
  showWriters();
  byId('stores').replaceChildren(...stores.map(id => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Check ' + storeName(id);
    button.title = id;
    button.addEventListener('click', () => run('check', {target: id}));
    return button;
  }));
  showNotes(readId);
}

async function request(action, body) {
  const response = await fetch('/api/' + action, action === 'state'
    ? {cache: 'no-store'}
    : {
        method: 'POST',
        headers: {'Content-Type': 'application/json', 'x-kit-demo': '1'},
        body: JSON.stringify(body),
      });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(data.error || 'Request failed.');
  return data;
}

const messages = {
  check: 'Verifying the selected canister…',
  state: 'Checking the local canisters…',
  hold: 'Pausing writes…',
  reopen: 'Checking eligible writers before reopening…',
  multi: 'Verifying the first writer…',
  drain: 'Stopping new assignments…',
  rejoin: 'Checking the returning writer…',
  batch: 'Writing 12 sample notes…',
  connect: 'Connecting the prepared canister…',
  prepare: 'Preparing a local canister…',
  resume: 'Checking the pending connection…',
  write: 'Writing a note…',
  read: 'Reading the original canister…',
};

async function run(action, body = {}) {
  if (busy) return;
  busy = true;
  document.querySelectorAll('button').forEach(button => { button.disabled = true; });
  text.readOnly = true;
  const error = byId('error');
  const status = byId('status');
  byId('sample').textContent = '';
  error.hidden = true;
  status.textContent = messages[action];
  try {
    state = await request(action, body);
    if (action === 'write') edited = false;
    render(action === 'read' ? body.id : undefined);
    if (action === 'check') byId('sample').textContent = state.result;
    status.textContent = action === 'check' ? '' : action === 'read' ? 'Read note ' + body.id + ' from its original canister.'
      : action === 'state' ? '' : state.result || 'Local state updated.';
  } catch (problem) {
    status.textContent = '';
    error.hidden = false;
    error.textContent = problem.message;
    // A lost reply leaves the operation's outcome unknown. Never replay it automatically.
    try {
      state = await request('state');
      render();
    } catch {
      state = undefined;
      error.textContent += ' Refresh to check the current state before continuing.';
    }
  } finally {
    text.readOnly = false;
    byId('refresh').disabled = false;
    busy = false;
  }
}

for (const action of ['multi', 'batch']) {
  byId(action).addEventListener('click', () => run(action, {generation: state.generation}));
}
byId('refresh').addEventListener('click', () => run('state'));
byId('maintenance').addEventListener('click', () => run(state.held ? 'reopen' : 'hold', {generation: state.generation}));
byId('connect').addEventListener('click', () => {
  if (state.pending) return run('resume', {target: state.pending});
  if (!state.prepared) return run('prepare');
  return run('connect', {generation: state.generation, target: state.prepared});
});
text.addEventListener('input', () => {
  edited = true;
  byId('write').disabled = busy || !space() || state.held || !text.value.trim();
});
byId('compose').addEventListener('submit', event => {
  event.preventDefault();
  if (!byId('write').disabled) run('write', {text: text.value, generation: state.generation});
});
run('state');
