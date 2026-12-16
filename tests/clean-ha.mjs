import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const origin = 'http://127.0.0.1:18123';
const tokenPath = join(tmpdir(), 'shopmate-clean-ha-test-token');
const name = 'ShopMate synthetic smoke item';
let token;

async function request(path, data, form = false) {
  const headers = token ? { Authorization: 'Bearer ' + token } : {};
  let body;
  if (data) {
    headers['Content-Type'] = form ? 'application/x-www-form-urlencoded' : 'application/json';
    body = form ? new URLSearchParams(data) : JSON.stringify(data);
  }
  const response = await fetch(origin + path, {
    method: data ? 'POST' : 'GET', headers, body, signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw Error(path + ': HTTP ' + response.status);
  return response;
}
const json = async (...args) => (await request(...args)).json();

async function waitFor(label, callback) {
  let last;
  for (let i = 0; i < 75; i++) {
    try {
      const result = await callback();
      if (result) return result;
    } catch (error) { last = error.message; }
    await sleep(1200);
  }
  throw Error(label + ' not ready' + (last ? ': ' + last : ''));
}

function listItems(entity) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(origin.replace('http:', 'ws:') + '/api/websocket');
    const timer = setTimeout(() => finish(Error('Todo websocket timeout')), 8000);
    function finish(error, value) {
      clearTimeout(timer);
      ws.close();
      if (error) reject(error);
      else resolve(value);
    }
    ws.addEventListener('error', () => finish(Error('Todo websocket failed')));
    ws.addEventListener('message', ({data}) => {
      const msg = JSON.parse(data);
      if (msg.type === 'auth_required') ws.send(JSON.stringify({type:'auth', access_token:token}));
      if (msg.type === 'auth_invalid') finish(Error('Todo websocket authentication failed'));
      if (msg.type === 'auth_ok') ws.send(JSON.stringify({id:1, type:'todo/item/list', entity_id:entity}));
      if (msg.type === 'result' && msg.id === 1) {
        finish(msg.success ? null : Error('Todo websocket list failed'), msg.result?.items);
      }
    });
  });
}

const phase = process.argv[2];
assert.ok(['install', 'upgraded', 'previous', 'replacement'].includes(phase), 'Unexpected test phase');
const firstBoot = phase === 'install' || phase === 'previous';
if (firstBoot) {
  await waitFor('Onboarding', () => json('/api/onboarding'));
  const client_id = origin + '/';
  const {auth_code} = await json('/api/onboarding/users', {
    name:'ShopMate Smoke', username:'shopmate-smoke', password:randomBytes(24).toString('hex'),
    client_id, language:'en'
  });
  token = (await json('/auth/token', {grant_type:'authorization_code', code:auth_code, client_id}, true)).access_token;
  assert.ok(token);
  await writeFile(tokenPath, token, {mode:0o600});
  const flow = await waitFor('Configuration API', () => json('/api/config/config_entries/flow', {handler:'shopmate'}));
  assert.equal(flow.type, 'form');
  const result = await json('/api/config/config_entries/flow/' + flow.flow_id, {language:'en'});
  assert.equal(result.type, 'create_entry');
} else {
  token = await readFile(tokenPath, 'utf8');
}
const sensor = await waitFor('ShopMate catalogue', () => json('/api/states/sensor.shopmate_products'));
assert.ok(sensor.attributes.products.some(product => product.id === 'starter-rice'));
const states = await waitFor('ShopMate shared list', async () => {
  const all = await json('/api/states');
  return all.find(state => state.attributes.shopmate_shared === true);
});
const card = await (await request('/shopmate_panel/shopmate-app-card.js')).text();
if (phase !== 'previous') {
  assert.match(card, /shopmate-app-card-editor/);
  assert.match(card, /data-shopping-folded/);
}
await request('/shopmate_panel/recipes-ui.js?v=3');
if (firstBoot) {
  await json('/api/services/shopmate/add_to_list', {product_name:name, quantity:2});
}
if (phase === 'install') {
  const product = 'ShopMate smoke Bread';
  const add = quantity => json('/api/services/shopmate/add_to_list', {product_name:product, quantity, merge:true});
  await add(1);
  const original = (await listItems(states.entity_id)).find(item => item.summary.startsWith(product));
  assert.ok(original?.uid);
  await add(1);
  const rows = (await listItems(states.entity_id)).filter(item => item.summary.startsWith(product));
  assert.equal(rows.length, 1, 'Repeated additions must use the existing row');
  assert.equal(rows[0].uid, original.uid);
  assert.ok(rows[0].summary.startsWith(product + ' - 2 x '));
  await json('/api/services/todo/remove_item', {entity_id:states.entity_id, item:original.uid});
}
if (phase === 'install' || phase === 'previous' || phase === 'replacement') {
  const row = (await listItems(states.entity_id)).find(item => item.summary.includes(name));
  assert.ok(row?.uid, 'Test item missing from the dedicated list');
  if (phase === 'previous') {
    assert.equal(row.status, 'needs_action');
    console.log('Previous integration revision persisted an active test item');
    process.exit(0);
  }
  await json('/api/services/todo/update_item', {entity_id:states.entity_id, item:row.uid, status:'completed'});
}
const found = (await listItems(states.entity_id)).find(item => item.summary.includes(name));
assert.equal(found?.status, 'completed');
try {
  await waitFor('Purchase history', async () => {
    const current = await json('/api/states/sensor.shopmate_products');
    const purchase = current.attributes.history.find(row => row.type === 'purchased' && row.product.includes(name));
    if (!purchase) return false;
    assert.equal(purchase.product, name);
    assert.equal(purchase.quantity, 2);
    return true;
  });
} catch (error) {
  const current = await json('/api/states/sensor.shopmate_products');
  console.error('Synthetic test data:', JSON.stringify({item: found, history: current.attributes.history}));
  throw error;
}
console.log('ShopMate clean HA phase passed: ' + phase);
