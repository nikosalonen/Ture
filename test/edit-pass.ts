import test from 'ava';
import {planEditPass} from '../main/converters/edit-pass';

const box = {
  x: 0, y: 0, width: 10, height: 10, mode: 'box', strength: 1,
} as const;
const redactions = {width: 100, height: 100, areas: [box]};

test('hidden areas without clips get their own pass, which keeps only the exported range', t => {
  t.deepEqual(planEditPass({startTime: 3, endTime: 10, redactions}), {pass: 'redactions', startTime: 0, endTime: 7});
});

test('clips take the timeline pass, which hides the areas too', t => {
  const clips = [
    {
      id: 'a', startTime: 0, endTime: 2, speed: 1,
    },
    {
      id: 'b', startTime: 4, endTime: 8, speed: 2,
    },
  ];

  // 2 s at normal speed plus 4 s at double speed.
  t.deepEqual(planEditPass({
    startTime: 3, endTime: 10, clips, redactions,
  }), {pass: 'timeline', startTime: 0, endTime: 4});
});

test('without clips or areas no pass runs and the range stays', t => {
  t.deepEqual(planEditPass({startTime: 3, endTime: 10}), {pass: undefined, startTime: 3, endTime: 10});
  t.deepEqual(planEditPass({
    startTime: 3, endTime: 10, clips: [], redactions: {...redactions, areas: []},
  }), {pass: undefined, startTime: 3, endTime: 10});
});
