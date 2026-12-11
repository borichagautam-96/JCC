// The claim form's live budget bar must say "over" exactly when Submit would refuse the claim.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { poFit } from '../../src/utils/poFit.js';

const fit = (usedAmount, claimAmount, totalAmount = 1000) => poFit({ totalAmount, usedAmount, claimAmount });

test('a claim that fits, one near the limit, one that fills it exactly', () => {
  assert.equal(fit(400, 100).state, 'ok');
  assert.equal(fit(400, 100).left, 500);
  assert.equal(fit(400, 500).state, 'near');
  assert.equal(fit(400, 600).state, 'near');
  assert.equal(fit(400, 600).left, 0);
});

test('over by what the claim adds beyond the total', () => {
  const f = fit(900, 250);
  assert.equal(f.state, 'over');
  assert.equal(f.overBy, 150);
  assert.equal(f.alreadyOver, false);
  // the bar rescales so the overrun is visible, with the limit marked inside it
  assert.equal(f.usedShare + f.claimShare, 1);
  assert.ok(f.limitShare < 1);
});

test('an overspent PO is over whatever is typed, and a PO with no budget takes no claim', () => {
  assert.deepEqual([fit(1200, 0).state, fit(1200, 0).overBy], ['over', 200]);
  assert.equal(fit(1200, 50).overBy, 200);
  assert.equal(fit(0, 10, 0).state, 'over');
  assert.equal(fit(0, 0, 0).state, 'ok');
});

test('blank or negative amounts count as nothing', () => {
  for (const amount of ['', undefined, -5, 'abc']) assert.equal(fit(400, amount).claim, 0);
});
