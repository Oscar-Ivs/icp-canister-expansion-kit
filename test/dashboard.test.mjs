import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { local } from '../tools/kit.mjs';
import { demoSession, serve } from '../tools/dashboard.mjs';

test('dashboard connects a prepared canister once and reads both routes over HTTP', () =>
  local(async pic => {
    const { url, close } = await serve(await demoSession(pic));
    try {
      const post = (cmd, data) => fetch(url + '/api/' + cmd, {
        method: 'POST', body: JSON.stringify(data),
        headers: { 'content-type': 'application/json', 'x-kit-demo': '1', origin: url }
      });
      const first = await (await fetch(url + '/api/state')).json();
      assert.equal(first.stores.length, 1);
      const plan = { target: first.prepared, generation: first.generation };
      const connected = await (await post('connect', plan)).json();
      assert.equal(connected.writer, first.prepared, connected.error);
      assert.equal((await post('connect', plan)).status, 409);
      assert.equal((await post('write', { generation: first.generation, text: 'Stale' })).status, 409);
      const { notes } = await (await post('write', { generation: connected.generation, text: 'Second' })).json();
      assert.deepEqual(notes.map(n => n.home), [first.writer, first.prepared]);
      for (const [i, expected] of ['A note on the first canister.', 'Second'].entries()) {
        const { result } = await (await post('read', { id: notes[i].id })).json();
        assert.equal(result, expected);
      }
    } finally { await close(); }
  }));

test('Chrome rejects a stale tab after rotation and reads both notes on mobile', {
  skip: process.env.CHROME_PATH ? false : 'Set CHROME_PATH to run the optional browser test'
}, () => local(async pic => {
  const { url, close } = await serve(await demoSession(pic));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    const click = name => page.getByRole('button', { name, exact: true }).click();
    const visible = text => page.getByText(text, { exact: true }).waitFor({ state: 'visible' });
    await page.locator('#writer', { hasText: 'Canister 1' }).waitFor();
    await click('Pause writes');
    await visible('Reopen writes');
    const stale = await context.newPage();
    await stale.setViewportSize({ width: 360, height: 780 });
    stale.on('pageerror', e => errors.push(e.message));
    await stale.goto(url);
    await stale.locator('#writer', { hasText: 'Canister 1' }).waitFor();
    const reopen = stale.getByRole('button', { name: 'Reopen writes' });
    await reopen.waitFor();
    await click('Connect canister');
    await page.locator('#writer', { hasText: 'Canister 2' }).waitFor();
    assert.equal(await page.locator('#write').isDisabled(), true);

    // The old tab must refresh its view without replaying the rejected action.
    const posts = [];
    stale.on('request', req => {
      if (req.method() === 'POST') posts.push(new URL(req.url()).pathname);
    });
    await reopen.click();
    await stale.locator('#writer', { hasText: 'Canister 2' }).waitFor();
    assert.match(await stale.getByRole('alert').innerText(), /out of date.*review the current writer/i);
    assert.equal(await stale.locator('#write').isDisabled(), true);
    assert.equal(await reopen.isEnabled(), true);
    assert.equal((await (await fetch(url + '/api/state')).json()).held, true);
    assert.deepEqual(posts, ['/api/reopen']);
    assert.equal(await stale.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await click('Reopen writes');
    await visible('Pause writes');
    await page.locator('textarea').fill('New destination');
    await click('Write note');
    await visible('Note 2');
    await page.setViewportSize({ width: 360, height: 780 });
    await click('Read note 1');
    await visible('A note on the first canister.');
    await click('Read note 2');
    await page.locator('output', { hasText: 'New destination' }).waitFor();
    await click('Check Canister 1');
    await page.locator('#sample', { hasText: 'local cycles remaining' }).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await close();
  }
}));

test('interrupted demo resumes only the displayed target and keeps the hold', () =>
  local(async pic => {
    const session = await demoSession(pic, true);
    const before = await session.snapshot();
    assert.equal(before.held, true);
    assert.ok(before.pending);
    await assert.rejects(session.action('reopen', { generation: before.generation }), /pending.*resume checks/i);
    await assert.rejects(session.action('reopen', { generation: before.generation - 1 }), /out of date.*pending/i);
    assert.deepEqual(await session.snapshot(), before);
    await assert.rejects(session.action('resume', { target: before.writer }));
    await session.action('resume', { target: before.pending });
    const after = await session.snapshot();
    assert.equal(after.writer, before.pending);
    assert.equal(after.held, true);
    assert.equal(after.pending, null);
    assert.match(await session.action('check', { target: before.writer }), /1 note .*local cycles/);
    await session.action('reopen', { generation: after.generation });
    assert.equal((await session.snapshot()).held, false);
    await assert.rejects(session.action('reopen', { generation: after.generation }), /already open/i);
  }));

test('Chrome shows real writer counts, drain and rejoin on a narrow screen', {
  skip: process.env.CHROME_PATH ? false : 'Set CHROME_PATH to run the optional browser test'
}, () => local(async pic => {
  const { url, close } = await serve(await demoSession(pic));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    const click = name => page.getByRole('button', { name, exact: true }).click();
    const visible = text => page.getByText(text, { exact: true }).waitFor();
    await click('Enable multi-writer mode');
    await visible('1 eligible writer');
    await click('Connect canister');
    await visible('2 eligible writers');
    await click('Prepare canister');
    await click('Connect canister');
    await visible('3 eligible writers');
    await click('Write 12 samples');
    await visible('Note 13');
    const bars = page.locator('#pool progress');
    assert.deepEqual(await bars.evaluateAll(nodes => nodes.map(n => n.value)), [5, 4, 4]);
    await click('Drain Canister 1');
    await visible('2 eligible writers');
    await click('Write note');
    await visible('Note 14');
    assert.deepEqual(await bars.evaluateAll(nodes => nodes.map(n => n.value)), [5, 5, 4]);
    await click('Read note 1');
    await visible('A note on the first canister.');
    await click('Rejoin Canister 1');
    await visible('3 eligible writers');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await close();
  }
}));

test('the multi demo starts with three writers and a fourth prepared target', () =>
  local(async pic => {
    const session = await demoSession(pic, false, true);
    const initial = await session.snapshot();
    assert.equal(initial.writers.length, 3);
    assert.equal(initial.notes.length, 1);
    assert.ok(initial.prepared);
    await session.action('batch', { generation: initial.generation });
    const before = await session.snapshot();
    assert.deepEqual(before.writers.map(w => w.reserved), [5, 4, 4]);
    await session.action('connect', { target: before.prepared, generation: before.generation });
    const expanded = await session.snapshot();
    assert.equal(expanded.writers[3].target, before.prepared);
    assert.deepEqual(expanded.notes, before.notes);
    await assert.rejects(session.action('drain', {
      target: initial.writers[0].target, generation: before.generation
    }), /changed/);
    await session.action('batch', { generation: expanded.generation });
    assert.deepEqual((await session.snapshot()).writers.map(w => w.reserved), [8, 7, 7, 3]);
    assert.equal(await session.action('read', { id: 1 }), 'A note on the first canister.');
  }));
