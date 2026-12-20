import assert from 'node:assert/strict';
import test from 'node:test';
import { createCareerPicker } from '../electron/career-picker.mjs';

test('the launcher accepts only an available career or an explicit shared-only or cancel choice', async () => {
  const picker = createCareerPicker();
  const careers = [{ name: 'Local career' }, { name: 'Cloud & Friends', location: 'Steam Cloud' }];
  const response = picker.request(careers, 1);
  const { token } = picker.current();
  assert.deepEqual(picker.current(), { token, careers, preferredIndex: 1 });
  assert.throws(() => picker.request(careers, 0), /déjà ouvert/);
  assert.equal(picker.answer('old request', 0), false);
  assert.equal(picker.answer(token, '0'), false);
  assert.equal(picker.answer(token, -1), false);
  assert.equal(picker.answer(token, 2), false);
  assert.equal(picker.answer(token, 1), true);
  assert.equal(await response, 1);
  assert.equal(picker.current(), null);
  assert.equal(picker.answer(token, 'shared'), false);

  const shared = picker.request(careers, 0);
  assert.notEqual(picker.current().token, token);
  assert.equal(picker.answer(picker.current().token, 'shared'), true);
  assert.equal(await shared, 'shared');

  const cancelled = picker.request(careers, -1);
  assert.equal(picker.answer(picker.current().token, null), true);
  assert.equal(await cancelled, null);
});

test('closing the launcher while choosing ends the pending launch', async () => {
  const picker = createCareerPicker();
  const response = picker.request([{ name: 'A' }, { name: 'B' }], -1);
  picker.cancel();
  picker.cancel();
  assert.equal(await response, null);
  assert.equal(picker.current(), null);
});
