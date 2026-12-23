import {EventEmitter} from 'node:events';
import ava from 'ava';
import sinon from 'sinon';
import * as electron from './mocks/electron';

const test = ava.serial;

const {cleanUpOnQuit} = require('../main/utils/quit-cleanup');

const setup = (cleanUp: () => Promise<void>) => {
  const appEvents = new EventEmitter();
  const app = electron.app as any;
  app.on = appEvents.on.bind(appEvents);
  app.exit = sinon.fake();
  cleanUpOnQuit(cleanUp);

  const emit = (name: string) => {
    const event = {preventDefault: sinon.fake()};
    appEvents.emit(name, event);
    return event;
  };

  return {app, emit};
};

const nextTick = async () => new Promise(resolve => {
  setImmediate(resolve);
});

// Electron sends 'before-quit' first. The exports can cancel the quit then, and the editor can when its
// window closes after that.
test('nothing is cleaned up while the quit can still be canceled', async t => {
  const cleanUp = sinon.fake.resolves(undefined);
  const {app, emit} = setup(cleanUp);

  const event = emit('before-quit');
  await nextTick();

  t.true(cleanUp.notCalled);
  t.true(event.preventDefault.notCalled);
  t.true(app.exit.notCalled);
});

test('the app exits after the cleanup, once every window has closed', async t => {
  const {promise, resolve: finishCleanUp} = Promise.withResolvers<void>();
  const cleanUp = sinon.fake(async () => promise);
  const {app, emit} = setup(cleanUp);

  t.true(emit('will-quit').preventDefault.calledOnce);
  // Quitting again while the cleanup runs must not start a second one or skip the first.
  t.true(emit('will-quit').preventDefault.calledOnce);
  await nextTick();
  t.true(cleanUp.calledOnce);
  t.true(app.exit.notCalled);

  finishCleanUp();
  await nextTick();
  t.true(app.exit.calledOnceWithExactly(0));
});

test('the app exits even if the cleanup never finishes', t => {
  const clock = sinon.useFakeTimers();
  t.teardown(() => {
    clock.restore();
  });

  const {app, emit} = setup(async () => new Promise(() => {}));
  emit('will-quit');
  clock.tick(5000);

  t.true(app.exit.calledOnceWithExactly(0));
});
