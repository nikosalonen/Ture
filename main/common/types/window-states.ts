
export type EditorWindowState = {
  fps: number;
  // The file the editor plays: the video itself, or an H.264 copy if Chromium can't play it.
  // Missing if the video file is gone.
  previewFilePath: string | undefined;
  filePath: string;
  title: string;
  conversionId?: string;
};
