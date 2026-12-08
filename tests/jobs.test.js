import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptShot, createJob, jobResult, jobSentences, jobStep, redoShot, JOBS } from '../js/jobs.js';
import { M_PER } from '../js/units.js';

const ft = n => n * M_PER.ft;

test('a floor job takes two shots and says how much flooring to buy', () => {
  let job = createJob('floor');
  assert.equal(jobStep(job).number, 1);
  assert.equal(jobStep(job).total, 2);
  assert.match(jobStep(job).prompt, /far wall/);
  job = acceptShot(job, ft(14));
  assert.equal(job.done, false);
  assert.equal(jobStep(job).number, 2);
  job = acceptShot(job, ft(13));
  assert.equal(job.done, true);
  const result = jobResult(job);
  assert.ok(Math.abs(result.areaSqFt - 182) < 0.05);
  assert.ok(Math.abs(result.withWasteSqFt - 200.2) < 0.05);
  const line = jobSentences(result)[0];
  assert.match(line, /182 sq ft/);
  assert.match(line, /about 200 sq ft of flooring/);
});

test('redo drops the last shot, and a short second shot is not a height', () => {
  let job = createJob('height');
  job = acceptShot(job, 3);
  job = acceptShot(job, 5);
  assert.equal(job.done, true);
  const ok = jobResult(job);
  assert.ok(Math.abs(ok.heightM - 4) < 1e-9);
  assert.match(jobSentences(ok, { length: m => `${m} m` })[0], /4 m/);
  job = redoShot(job);
  assert.equal(job.done, false);
  assert.equal(job.index, 1);
  assert.deepEqual(job.values, [3]);
  job = acceptShot(job, 2);
  assert.equal(jobResult(job).error, 'short');
  assert.match(jobSentences(jobResult(job))[0], /aim higher/i);
});

test('paint, room size, concrete, and a single wall each finish with plain numbers', () => {
  let paint = createJob('paint');
  paint = acceptShot(acceptShot(paint, ft(12)), ft(8));
  const wall = jobResult(paint);
  assert.ok(Math.abs(wall.areaSqFt - 96) < 0.05);
  assert.ok(wall.gallons > 0);
  assert.match(jobSentences(wall)[0], /96 sq ft/);

  let room = createJob('room');
  room = acceptShot(acceptShot(acceptShot(room, ft(12)), ft(10)), ft(8));
  const sized = jobResult(room);
  assert.ok(Math.abs(sized.floorM2 - ft(12) * ft(10)) < 1e-9);
  assert.match(jobSentences(sized)[0], /floor is/);

  let pour = createJob('concrete');
  pour = acceptShot(acceptShot(acceptShot(pour, 3), 2), 0.1);
  const gravel = jobResult(pour);
  assert.ok(Math.abs(gravel.volumeM3 - 0.6) < 1e-9);
  assert.match(jobSentences(gravel)[0], /concrete or gravel/);

  let one = createJob('wall');
  assert.equal(acceptShot(one, 0), one);
  one = acceptShot(one, ft(20));
  assert.equal(one.done, true);
  assert.match(jobSentences(jobResult(one))[0], /length is/);
  assert.equal(JOBS.some(j => j.title === 'Height I can\'t reach'), true);
  assert.equal(JOBS.some(j => /Pythagoras/.test(j.title)), false);
});
