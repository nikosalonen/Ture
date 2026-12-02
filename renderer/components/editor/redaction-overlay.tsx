import {useEffect, useRef, useState} from 'react';
import classNames from 'classnames';
import {
  getAreaBetweenPoints,
  getCanvasAreaFromImageArea,
  getCanvasPointFromClientPoint,
  getContainedRectangle,
  getOverlayRectangle,
  type Area,
  type Point,
  type Rectangle,
  type Size,
} from 'common/screenshot-canvas';
import VideoMetadataContainer from './video-metadata-container';
import RedactionContainer from './redaction-container';

// Shorter drags, in pixels of the video as the editor shows it, count as clicks and add nothing.
const minimumSize = 2;

// Shrinks the area to one pixel per block, at most halving it per step. One big downscale samples only
// a few pixels per block, which gives harsh blocks that flicker during playback, so halving steps blend
// each block more evenly. This is a close preview, not an exact match: the export's blocks are a fixed
// size from the area's corner, while these stretch to fill the area.
const drawPixelated = (
  {canvas, scratch}: {canvas: HTMLCanvasElement; scratch: HTMLCanvasElement},
  video: HTMLVideoElement,
  area: Area,
  strength: number,
) => {
  const columns = Math.max(1, Math.round(area.width / strength));
  const rows = Math.max(1, Math.round(area.height / strength));
  let width = Math.max(columns, Math.ceil(area.width / 2));
  let height = Math.max(rows, Math.ceil(area.height / 2));

  if (canvas.width !== columns || canvas.height !== rows) {
    canvas.width = columns;
    canvas.height = rows;
  }

  if (scratch.width < width || scratch.height < height) {
    scratch.width = width;
    scratch.height = height;
  }

  const context = canvas.getContext('2d');
  const scratchContext = scratch.getContext('2d');
  if (!context || !scratchContext) {
    return;
  }

  scratchContext.imageSmoothingQuality = 'high';
  scratchContext.drawImage(video, area.x, area.y, area.width, area.height, 0, 0, width, height);

  while (width >= columns * 2 || height >= rows * 2) {
    const nextWidth = Math.max(columns, Math.ceil(width / 2));
    const nextHeight = Math.max(rows, Math.ceil(height / 2));
    scratchContext.drawImage(scratch, 0, 0, width, height, 0, 0, nextWidth, nextHeight);
    width = nextWidth;
    height = nextHeight;
  }

  context.imageSmoothingQuality = 'high';
  context.drawImage(scratch, 0, 0, width, height, 0, 0, columns, rows);
};

// CSS has no pixelate filter, so the preview redraws the area into a small canvas on every video frame.
const PixelatePreview = ({video, area, strength}: {video: HTMLVideoElement; area: Area; strength: number}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const {
    x, y, width, height,
  } = area;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const scratch = document.createElement('canvas');
    let frameRequest: number | undefined;
    const draw = () => {
      drawPixelated({canvas, scratch}, video, {
        x, y, width, height,
      }, strength);
    };

    // Asks for the next frame before drawing, so one failed draw doesn't stop the preview.
    const onFrame = () => {
      frameRequest = video.requestVideoFrameCallback(onFrame);
      draw();
    };

    draw();
    frameRequest = video.requestVideoFrameCallback(onFrame);
    video.addEventListener('seeked', draw);
    video.addEventListener('loadeddata', draw);

    return () => {
      if (frameRequest !== undefined) {
        video.cancelVideoFrameCallback(frameRequest);
      }

      video.removeEventListener('seeked', draw);
      video.removeEventListener('loadeddata', draw);
    };
  }, [video, x, y, width, height, strength]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        display: 'block', width: '100%', height: '100%', imageRendering: 'pixelated',
      }}
    />
  );
};

// Keeps the video element's box, relative to the overlay, up to date when either one changes size.
const useVideoBox = (video: HTMLVideoElement | undefined, overlay: HTMLDivElement | undefined) => {
  const [box, setBox] = useState<Rectangle>();

  useEffect(() => {
    if (!video || !overlay) {
      return;
    }

    const measure = () => {
      const videoRect = video.getBoundingClientRect();
      const overlayRect = overlay.getBoundingClientRect();
      setBox({
        left: videoRect.left - overlayRect.left,
        top: videoRect.top - overlayRect.top,
        width: videoRect.width,
        height: videoRect.height,
      });
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(video);
    observer.observe(overlay);
    return () => {
      observer.disconnect();
    };
  }, [video, overlay]);

  return box;
};

const toStyle = ({
  left, top, width, height,
}: Rectangle) => ({
  left, top, width, height,
});

// With `isInteractive` false, the overlay only shows the areas. Other views of the video, such as the
// play bar's hover preview, use it that way so they never show what the areas hide.
const RedactionOverlay = ({video, isInteractive = true}: {video?: HTMLVideoElement; isInteractive?: boolean}) => {
  const [overlay, setOverlay] = useState<HTMLDivElement>();
  const {width, height} = VideoMetadataContainer.useContainer();
  const {
    redactions, isRedacting: isEditorRedacting, setIsRedacting, add, remove,
  } = RedactionContainer.useContainer();
  const isRedacting = isInteractive && isEditorRedacting;
  const videoBox = useVideoBox(video, overlay);
  const [draft, setDraft] = useState<Area>();
  const startRef = useRef<Point>(undefined);
  const size: Size = {width, height};
  const canShow = video !== undefined && videoBox !== undefined && width > 0 && height > 0;
  // CSS pixels per source video pixel.
  const scale = canShow ? getContainedRectangle(videoBox, size).width / width : 1;

  useEffect(() => {
    if (!isRedacting) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }

      startRef.current = undefined;
      setDraft(undefined);
      setIsRedacting(false);
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isRedacting]);

  const getPoint = (event: React.PointerEvent) => getCanvasPointFromClientPoint({
    client: {x: event.clientX, y: event.clientY},
    bounds: video.getBoundingClientRect(),
    canvasSize: size,
  });

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!isRedacting || !canShow || event.button !== 0) {
      return;
    }

    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    startRef.current = getPoint(event);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (startRef.current) {
      setDraft(getAreaBetweenPoints(startRef.current, getPoint(event)));
    }
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    startRef.current = undefined;
    setDraft(undefined);

    if (!start) {
      return;
    }

    // Whole pixels of the shown video, rounded outward and kept inside the frame.
    const area = getCanvasAreaFromImageArea(getAreaBetweenPoints(start, getPoint(event)), {x: 0, y: 0, ...size}, size);
    if (area && area.width >= minimumSize && area.height >= minimumSize) {
      add(area);
    }
  };

  const onPointerCancel = () => {
    startRef.current = undefined;
    setDraft(undefined);
  };

  return (
    <div
      ref={element => {
        setOverlay(element ?? undefined);
      }}
      className={classNames('redaction-overlay', {active: isRedacting})}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      {canShow && redactions.map(redaction => (
        <div
          key={redaction.id}
          className={`redaction ${redaction.mode}`}
          style={{
            ...toStyle(getOverlayRectangle(redaction, size, videoBox)),
            backdropFilter: redaction.mode === 'blur' ? `blur(${redaction.strength * scale}px)` : undefined,
          }}
        >
          {redaction.mode === 'pixelate' && <PixelatePreview video={video} area={redaction} strength={redaction.strength}/>}
          {isRedacting && (
            <button
              type='button'
              className='remove'
              title='Remove this area'
              aria-label='Remove this hidden area'
              onPointerDown={event => {
                event.stopPropagation();
              }}
              onClick={() => {
                remove(redaction.id);
              }}
            >
              ×
            </button>
          )}
        </div>
      ))}
      {canShow && draft && <div className='draft' style={toStyle(getOverlayRectangle(draft, size, videoBox))}/>}
      <style jsx>{`
        .redaction-overlay {
          inset: 0;
          overflow: hidden;
          pointer-events: none;
          position: absolute;
        }

        /* Above the title bar's hover zone (z-index 1000), so a drag can start anywhere on the video. */
        .redaction-overlay.active {
          cursor: crosshair;
          pointer-events: auto;
          -webkit-app-region: no-drag;
          z-index: 1001;
        }

        .redaction {
          overflow: hidden;
          position: absolute;
        }

        .redaction.box {
          background: #000;
        }

        /* Covers the area until the preview has drawn a frame, so the video never shows through. */
        .redaction.pixelate {
          background: #000;
        }

        .active .redaction {
          outline: 1px dashed rgba(255, 255, 255, 0.75);
        }

        .draft {
          background: rgba(255, 255, 255, 0.12);
          border: 1px dashed #fff;
          position: absolute;
        }

        .remove {
          align-items: center;
          background: rgba(0, 0, 0, 0.7);
          border: 1px solid rgba(255, 255, 255, 0.5);
          border-radius: 50%;
          color: #fff;
          cursor: pointer;
          display: flex;
          font-size: 12px;
          height: 18px;
          justify-content: center;
          line-height: 1;
          padding: 0;
          position: absolute;
          right: 3px;
          top: 3px;
          width: 18px;
        }

        .remove:hover {
          background: #ff5f57;
        }
      `}</style>
    </div>
  );
};

export default RedactionOverlay;
