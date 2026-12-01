import {createContainer} from 'unstated-next';
import {useState} from 'react';
import type {RedactionMode, VideoRedaction} from 'common/types';
import type {Area} from 'common/screenshot-canvas';

// The id only keys the overlay's elements. It isn't sent with the export.
export type EditorRedaction = VideoRedaction & {id: string};

// Areas hidden in every frame of the export, in source video pixels.
const useRedactions = () => {
  const [redactions, setRedactions] = useState<EditorRedaction[]>([]);
  const [isRedacting, setIsRedacting] = useState(false);
  const [mode, setMode] = useState<RedactionMode>('pixelate');
  const [strength, setStrength] = useState(16);

  const add = (area: Area) => {
    setRedactions(list => [...list, {
      ...area, mode, strength, id: `${Date.now()}-${Math.random()}`,
    }]);
  };

  const remove = (id: string) => {
    setRedactions(list => list.filter(redaction => redaction.id !== id));
  };

  const getVideoRedactions = (): VideoRedaction[] => redactions.map(({id, ...redaction}) => redaction);

  const clear = () => {
    setRedactions([]);
  };

  return {
    redactions, isRedacting, setIsRedacting, mode, setMode, strength, setStrength, add, remove, clear, getVideoRedactions,
  };
};

const RedactionContainer = createContainer(useRedactions);
export default RedactionContainer;
