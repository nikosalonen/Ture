import useEditorWindowState from './use-editor-window-state';

// The URL of the video to show. Always the preview when there is one, since Chromium can't play
// every recording.
const useVideoSource = () => {
  const {filePath, previewFilePath} = useEditorWindowState();
  return `file://${previewFilePath ?? filePath}`;
};

export default useVideoSource;
