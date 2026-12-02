import {createContainer} from 'unstated-next';
import {useState} from 'react';
import type {RedactionMode, VideoRedaction, VideoRedactions} from 'common/types';
import type {Area, Size} from 'common/screenshot-canvas';

// The id only keys the overlay's elements. It isn't sent with the export.
export type EditorRedaction = VideoRedaction & {id: string};

// Holds the areas hidden in every frame of the export, in pixels of the video as the editor shows it.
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

  // `size` is the video's size in the editor, which the areas are measured in.
  const getVideoRedactions = ({width, height}: Size): VideoRedactions => ({
    width,
    height,
    areas: redactions.map(({id, ...redaction}) => redaction),
  });

  const clear = () => {
    setRedactions([]);
  };

  return {
    redactions, isRedacting, setIsRedacting, mode, setMode, strength, setStrength, add, remove, clear, getVideoRedactions,
  };
};

const RedactionContainer = createContainer(useRedactions);
export default RedactionContainer;
