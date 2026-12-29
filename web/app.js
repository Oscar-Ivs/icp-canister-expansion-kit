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

function render(readId) {
  const {held, generation, stores, notes, writer, pending, prepared} = state;
  const limit = stores.length >= 6;
  const current = writer ? storeName(writer) : 'No writer';
  byId('held').hidden = !held;
  const toggle = byId('maintenance');
  toggle.querySelector('span').textContent = held ? 'Reopen writes' : 'Pause writes';
  byId('pause-icon').setAttribute('d', held ? 'M7 5l11 7-11 7z' : 'M8 6v12m8-12v12');
  toggle.disabled = held && (!writer || !!pending);
  byId('writer-label').textContent = held ? 'Selected writer · Paused' : 'Active writer';
  byId('generation').textContent = 'Generation ' + generation;
  byId('writer').textContent = current;
  byId('writer-id').textContent = writer || '';
  const count = notes.filter(note => note.home === writer).length;
  byId('writer-info').textContent = count + (count === 1 ? ' note here' : ' notes here')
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
    : pending ? 'Finish the connection before writing.'
    : writer ? 'This will go to ' + current + '.' : 'Connect a canister first.';
  if (!edited) text.value = 'Sample note ' + (notes.length + 1);
  byId('write').disabled = held || !!pending || !writer || !text.value.trim();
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
  reopen: 'Checking the writer before reopening…',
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

byId('refresh').addEventListener('click', () => run('state'));
byId('maintenance').addEventListener('click', () => run(state.held ? 'reopen' : 'hold', {generation: state.generation}));
byId('connect').addEventListener('click', () => {
  if (state.pending) return run('resume', {target: state.pending});
  if (!state.prepared) return run('prepare');
  return run('connect', {generation: state.generation, target: state.prepared});
});
text.addEventListener('input', () => {
  edited = true;
  byId('write').disabled = busy || !state?.writer || state.held || !!state.pending || !text.value.trim();
});
byId('compose').addEventListener('submit', event => {
  event.preventDefault();
  if (!byId('write').disabled) run('write', {text: text.value, generation: state.generation});
});
run('state');
