
export type EditorWindowState = {
  fps: number;
  // The file the editor plays: the video itself if it is H.264, otherwise an H.264 copy.
  // Missing if the video file is gone.
  previewFilePath: string | undefined;
  filePath: string;
  title: string;
  conversionId?: string;
};
