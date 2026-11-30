export type Rectangle = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type Size = {
  width: number;
  height: number;
};

export type Point = {
  x: number;
  y: number;
};

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

export const getContainedRectangle = (bounds: Rectangle, content: Size): Rectangle => {
  if (bounds.width <= 0 || bounds.height <= 0 || content.width <= 0 || content.height <= 0) {
    return {...bounds, width: 0, height: 0};
  }

  const scale = Math.min(bounds.width / content.width, bounds.height / content.height);
  const width = content.width * scale;
  const height = content.height * scale;

  return {
    left: bounds.left + ((bounds.width - width) / 2),
    top: bounds.top + ((bounds.height - height) / 2),
    width,
    height,
  };
};

export const getCanvasPointFromClientPoint = ({
  client,
  bounds,
  canvasSize,
}: {
  client: Point;
  bounds: Rectangle;
  canvasSize: Size;
}): Point => {
  const rendered = getContainedRectangle(bounds, canvasSize);

  if (rendered.width <= 0 || rendered.height <= 0) {
    return {x: 0, y: 0};
  }

  return {
    x: clamp(((client.x - rendered.left) / rendered.width) * canvasSize.width, 0, canvasSize.width),
    y: clamp(((client.y - rendered.top) / rendered.height) * canvasSize.height, 0, canvasSize.height),
  };
};

// An axis-aligned area, in either image pixels or canvas pixels.
export type Area = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export const getAreaBetweenPoints = (start: Point, end: Point): Area => ({
  x: Math.min(start.x, end.x),
  y: Math.min(start.y, end.y),
  width: Math.abs(end.x - start.x),
  height: Math.abs(end.y - start.y),
});

// The canvas shows the `source` part of the image, scaled to `canvasSize`.
export const getImageAreaFromCanvasArea = (area: Area, source: Area, canvasSize: Size): Area => {
  const scaleX = source.width / canvasSize.width;
  const scaleY = source.height / canvasSize.height;

  return {
    x: source.x + (area.x * scaleX),
    y: source.y + (area.y * scaleY),
    width: area.width * scaleX,
    height: area.height * scaleY,
  };
};

// Rounds outward to whole canvas pixels, so a redaction never leaves a partly covered pixel visible.
// Returns undefined when no part of the area is on the canvas.
export const getCanvasAreaFromImageArea = (area: Area, source: Area, canvasSize: Size): Area | undefined => {
  const scaleX = canvasSize.width / source.width;
  const scaleY = canvasSize.height / source.height;
  const left = clamp(Math.floor((area.x - source.x) * scaleX), 0, canvasSize.width);
  const top = clamp(Math.floor((area.y - source.y) * scaleY), 0, canvasSize.height);
  const right = clamp(Math.ceil((area.x + area.width - source.x) * scaleX), 0, canvasSize.width);
  const bottom = clamp(Math.ceil((area.y + area.height - source.y) * scaleY), 0, canvasSize.height);

  if (right <= left || bottom <= top) {
    return undefined;
  }

  return {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
};

// Where an area of the canvas appears inside the canvas element, in CSS pixels. The element can be
// larger than the drawn image (object-fit: contain letterboxes it), so outlines drawn over the canvas
// must follow the drawn image, the same way getCanvasPointFromClientPoint does.
export const getOverlayRectangle = (area: Area, canvasSize: Size, elementBox: Rectangle): Rectangle => {
  const image = getContainedRectangle(elementBox, canvasSize);
  const scale = image.width / canvasSize.width;

  return {
    left: image.left + (area.x * scale),
    top: image.top + (area.y * scale),
    width: area.width * scale,
    height: area.height * scale,
  };
};
