import {useRef, useEffect, useState} from 'react';
import useEditorWindowState from 'hooks/editor/use-editor-window-state';
import type {SaveSnapshotRequest} from 'common/types';
import {ipcRenderer as ipc} from '../../utils/ipc';
import {popupMenu} from '../../utils/menu-actions';
import VideoTimeContainer from './video-time-container';
import VideoMetadataContainer from './video-metadata-container';
import VideoControlsContainer from './video-controls-container';
import TimelineContainer from './timeline-container';
import RedactionContainer from './redaction-container';
import RedactionOverlay from './redaction-overlay';

const getVideoProps = (propsArray: Array<React.DetailedHTMLProps<React.VideoHTMLAttributes<HTMLVideoElement>, HTMLVideoElement>>) => {
  const handlers = new Map();

  for (const props of propsArray) {
    for (const [key, handler] of Object.entries(props)) {
      if (!handlers.has(key)) {
        handlers.set(key, []);
      }

      handlers.get(key).push(handler);
    }
  }

  return Object.fromEntries([...handlers].map(([key, handlerList]) => [key, () => {
    for (const handler of handlerList) {
      handler?.();
    }
  }]));
};

const Video = () => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoElement, setVideoElement] = useState<HTMLVideoElement>();
  const {filePath, previewFilePath} = useEditorWindowState();
  const src = `file://${previewFilePath ?? filePath}`;

  const videoTimeContainer = VideoTimeContainer.useContainer();
  const videoMetadataContainer = VideoMetadataContainer.useContainer();
  const videoControlsContainer = VideoControlsContainer.useContainer();
  const {activeClip} = TimelineContainer.useContainer();
  const {getVideoRedactions} = RedactionContainer.useContainer();

  useEffect(() => {
    videoTimeContainer.setVideoRef(videoRef.current);
    videoMetadataContainer.setVideoRef(videoRef.current);
    videoControlsContainer.setVideoRef(videoRef.current);
    setVideoElement(videoRef.current ?? undefined);
  }, []);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = activeClip?.speed ?? 1;
    }
  }, [activeClip?.speed]);

  const videoProps = getVideoProps([
    videoTimeContainer.videoProps,
    videoMetadataContainer.videoProps,
    videoControlsContainer.videoProps,
  ]);

  const onContextMenu = async () => {
    const video = videoRef.current;

    if (!video) {
      return;
    }

    const wasPaused = video.paused;

    if (!wasPaused) {
      await videoControlsContainer.pause();
    }

    await popupMenu([{
      label: 'Snapshot',
      click() {
        const request: SaveSnapshotRequest = {
          time: video.currentTime,
          redactions: getVideoRedactions({width: videoMetadataContainer.width, height: videoMetadataContainer.height}),
        };
        ipc.callMain('save-snapshot', request);
      },
    }]);

    if (!wasPaused) {
      videoControlsContainer.play();
    }
  };

  return (
    <div className='video-frame' onContextMenu={onContextMenu}>
      <video ref={videoRef} preload='auto' src={src} {...videoProps}/>
      <RedactionOverlay video={videoElement}/>
      <style jsx>{`
        .video-frame {
          flex: 1;
          min-width: 0;
          min-height: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          overflow: hidden;
          position: relative;
          background: #000;
        }

        video {
          width: 100%;
          height: 100%;
          max-height: calc(100vh - 180px);
          object-fit: contain;
          object-position: center center;
          display: block;
        }
      `}</style>
    </div>
  );
};

export default Video;
