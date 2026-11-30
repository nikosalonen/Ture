import test from 'ava';
import {
  getAreaBetweenPoints,
  getCanvasAreaFromImageArea,
  getCanvasPointFromClientPoint,
  getContainedRectangle,
  getImageAreaFromCanvasArea,
  getOverlayRectangle,
} from '../main/common/screenshot-canvas';

test('screenshot pointer mapping accounts for horizontal letterboxing', t => {
  const point = getCanvasPointFromClientPoint({
    client: {x: 250, y: 250},
    bounds: {
      left: 0, top: 0, width: 500, height: 500,
    },
    canvasSize: {width: 100, height: 200},
  });

  t.deepEqual(point, {x: 50, y: 100});
});

test('screenshot pointer mapping clamps to the rendered image rectangle', t => {
  const point = getCanvasPointFromClientPoint({
    client: {x: 125, y: 250},
    bounds: {
      left: 0, top: 0, width: 500, height: 500,
    },
    canvasSize: {width: 100, height: 200},
  });

  t.deepEqual(point, {x: 0, y: 100});
});

test('contained rectangle preserves canvas aspect ratio inside css bounds', t => {
  t.deepEqual(getContainedRectangle(
    {
      left: 10, top: 20, width: 800, height: 300,
    },
    {width: 400, height: 400},
  ), {
    left: 260,
    top: 20,
    width: 300,
    height: 300,
  });
});

test('area between points works in any drag direction', t => {
  t.deepEqual(getAreaBetweenPoints({x: 40, y: 10}, {x: 10, y: 30}), {
    x: 10, y: 10, width: 30, height: 20,
  });
});

test('canvas area maps to image pixels inside the cropped part', t => {
  const source = {
    x: 100, y: 50, width: 400, height: 200,
  };

  t.deepEqual(getImageAreaFromCanvasArea({
    x: 10, y: 20, width: 30, height: 40,
  }, source, {width: 200, height: 100}), {
    x: 120, y: 90, width: 60, height: 80,
  });
});

test('image area maps back to whole canvas pixels, rounded outward', t => {
  const source = {
    x: 100, y: 50, width: 400, height: 200,
  };

  t.deepEqual(getCanvasAreaFromImageArea({
    x: 120.5, y: 90.2, width: 59.2, height: 79.9,
  }, source, {width: 400, height: 200}), {
    x: 20, y: 40, width: 60, height: 81,
  });
});

test('image area is clipped to the visible part of the canvas', t => {
  const source = {
    x: 100, y: 100, width: 100, height: 100,
  };

  t.deepEqual(getCanvasAreaFromImageArea({
    x: 50, y: 150, width: 100, height: 100,
  }, source, {width: 100, height: 100}), {
    x: 0, y: 50, width: 50, height: 50,
  });
});

test('image area outside the crop has no canvas area', t => {
  const source = {
    x: 100, y: 100, width: 100, height: 100,
  };

  t.is(getCanvasAreaFromImageArea({
    x: 0, y: 0, width: 100, height: 100,
  }, source, {width: 100, height: 100}), undefined);
});

test('overlay follows the letterboxed image, not the whole canvas element', t => {
  // A 2880 × 1800 screenshot in a 996 × 528 element is drawn 844.8 px wide, starting 75.6 px in.
  const overlay = getOverlayRectangle(
    {
      x: 1440, y: 900, width: 720, height: 450,
    },
    {width: 2880, height: 1800},
    {
      left: 0, top: 0, width: 996, height: 528,
    },
  );
  const rounded = Object.fromEntries(Object.entries(overlay).map(([key, value]) => [key, Math.round(value * 1000) / 1000]));

  t.deepEqual(rounded, {
    left: 75.6 + 422.4,
    top: 264,
    width: 211.2,
    height: 132,
  });
});

test('overlay of a dragged area lines up with the drag on screen', t => {
  const element = {
    left: 52, top: 68, width: 996, height: 528,
  };
  const canvasSize = {width: 2880, height: 1800};
  const toCanvas = (x: number, y: number) => getCanvasPointFromClientPoint({client: {x, y}, bounds: element, canvasSize});
  const area = getAreaBetweenPoints(toCanvas(400, 300), toCanvas(200, 150));
  // The overlay is positioned inside the element, so shift it back to window coordinates.
  const overlay = getOverlayRectangle(area, canvasSize, {...element, left: 0, top: 0});
  const onScreen = [element.left + overlay.left, element.top + overlay.top, overlay.width, overlay.height].map(value => Math.round(value * 1000) / 1000);

  t.deepEqual(onScreen, [200, 150, 200, 150]);
});
