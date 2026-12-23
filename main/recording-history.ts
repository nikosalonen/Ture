/* eslint-disable @stylistic/array-element-newline -- each ffmpeg flag stays on one line with its value */
'use strict';

import {shell} from 'electron';
import fs from 'node:fs';
import Store from 'electron-store';
import {execa} from 'execa';
import tempy from 'tempy';
import type {Except} from 'type-fest';
import {windowManager} from './windows/manager';
import {plugins} from './plugins';
import {copyTextToClipboard} from './utils/clipboard';
import {generateTimestampedName} from './utils/timestamped-name';
import {Video} from './video';
import type {ApertureOptions} from './common/types';
import ffmpegPath from './utils/ffmpeg-path';

export type PastRecording = {
  filePath: string;
  name: string;
  date: string;
};

export type ActiveRecording = {
  apertureOptions: ApertureOptions;
  plugins: Record<string, Record<string, any>>;
} & PastRecording;

export const recordingHistory = new Store<{
  activeRecording: ActiveRecording;
  recordings: PastRecording[];
}>({
  name: 'recording-history',
  schema: {
    activeRecording: {
      type: 'object',
      properties: {
        filePath: {
          type: 'string',
        },
        name: {
          type: 'string',
        },
        date: {
          type: 'string',
        },
        apertureOptions: {
          type: 'object',
        },
        plugins: {
          type: 'object',
        },
      },
    },
    recordings: {
      type: 'array',
      default: [],
      items: {
        type: 'object',
        properties: {
          filePath: {
            type: 'string',
          },
          name: {
            type: 'string',
          },
          date: {
            type: 'string',
          },
        },
      },
    },
  },
});

export const setCurrentRecording = ({
  filePath,
  name = generateTimestampedName(),
  date = new Date().toISOString(),
  apertureOptions,
  plugins: pluginState,
}: Except<ActiveRecording, 'name' | 'date'> & {name?: string | undefined; date?: string | undefined}) => {
  recordingHistory.set('activeRecording', {
    filePath,
    name,
    date,
    apertureOptions,
    plugins: pluginState,
  });
};

export const updatePluginState = (state: ActiveRecording['plugins']) => {
  recordingHistory.set('activeRecording.plugins', state);
};

export const stopCurrentRecording = (recordingName?: string) => {
  const {filePath, name} = recordingHistory.get('activeRecording');
  addRecording({
    filePath,
    name: recordingName ?? name,
    date: new Date().toISOString(),
  });
  recordingHistory.delete('activeRecording');
};

export const getPastRecordings = (): PastRecording[] => {
  const recordings = recordingHistory.get('recordings', []);
  const validRecordings = recordings.filter(({filePath}) => fs.existsSync(filePath));
  recordingHistory.set('recordings', validRecordings);
  return validRecordings;
};

export const addRecording = (newRecording: PastRecording): PastRecording[] => {
  const recordings = [newRecording, ...recordingHistory.get('recordings', [])];
  const validRecordings = recordings.filter(({filePath}) => fs.existsSync(filePath));
  recordingHistory.set('recordings', validRecordings);
  return validRecordings;
};

// The editor asks before it discards a new recording. One that never got an editor, because its preview
// failed or wasn't ready yet, would be deleted without a question.
const isUnseenRecording = ({filePath}: PastRecording) => {
  const video = Video.fromId(filePath);
  return Boolean(video?.isNewRecording && !video.hasOpenedEditor);
};

export const cleanPastRecordings = () => {
  try {
    const recordings = getPastRecordings();
    const unseenRecordings = recordings.filter(recording => isUnseenRecording(recording));
    // Ture still asks the user about this one, and asks again at the next launch.
    const unansweredFilePath = recordingHistory.get('activeRecording')?.filePath;
    for (const recording of recordings) {
      if (unseenRecordings.includes(recording) || recording.filePath === unansweredFilePath) {
        continue;
      }

      try {
        if (fs.existsSync(recording.filePath)) {
          fs.unlinkSync(recording.filePath);
        }
      } catch (error) {
        console.error(`Failed to clean recording ${recording.filePath}:`, error);
      }
    }

    recordingHistory.set('recordings', unseenRecordings);
  } catch (error) {
    console.error('Failed to clean past recordings:', error);
  }
};

export const cleanUpRecordingPlugins = (usedPlugins: ActiveRecording['plugins']) => {
  const {recordingPlugins} = plugins;

  for (const [pluginName, services] of Object.entries(usedPlugins)) {
    const plugin = recordingPlugins.find(p => p.name === pluginName);
    for (const [serviceTitle, persistedState] of Object.entries(services)) {
      const service = plugin?.recordServices.find(s => s.title === serviceTitle);

      if (service?.cleanUp) {
        service.cleanUp(persistedState);
      }
    }
  }
};

// Why a recording is incomplete, for the dialog that offers it.
type IncompleteReason = {
  title: string;
  detail: string;
};

const tureCrashed: IncompleteReason = {
  title: 'Ture didn\'t shut down correctly.',
  detail: 'Looks like Ture crashed during a recording.',
};

const recorderFailed: IncompleteReason = {
  title: 'The recording was cut off.',
  detail: 'The recorder stopped before the recording was finished.',
};

export const handleIncompleteRecording = async (recording: ActiveRecording) => {
  cleanUpRecordingPlugins(recording.plugins);
  return offerIncompleteRecording(recording, tureCrashed);
};

const offerIncompleteRecording = async (recording: ActiveRecording, reason: IncompleteReason) => {
  try {
    await execa(ffmpegPath, [
      '-i', recording.filePath,
      // Verbosity level
      '-v', 'error',
      // Force file type to null (we don't want to actually generate a file)
      // https://trac.ffmpeg.org/wiki/Null
      '-f', 'null', '-',
    ]);
  } catch (error) {
    return handleCorruptRecording(recording, reason, (error as any).stderr);
  }

  return handleRecording(recording, reason);
};

const handleRecording = async (recording: ActiveRecording, reason: IncompleteReason) => {
  addRecording({
    filePath: recording.filePath,
    name: recording.name,
    date: recording.date,
  });

  return windowManager.dialog?.open({
    title: reason.title,
    detail: `${reason.detail} Ture was able to locate the file and it appears to be playable.`,
    buttons: [
      'Close',
      {
        label: 'Show in Finder',
        action() {
          shell.showItemInFolder(recording.filePath);
        },
      },
      {
        label: 'Show in Editor',
        action: async () => Video.getOrCreate({filePath: recording.filePath, title: recording.name}).openEditorWindow(),
      },
    ],
  });
};

const knownErrors = [{
  test: (error: string) => error.includes('moov atom not found'),
  async fix(filePath: string): Promise<string | void> {
    try {
      const outputPath = tempy.file({extension: 'mp4'});

      await execa(ffmpegPath, [
        '-i',
        filePath,
        // Copy both streams
        '-vcodec',
        'copy',
        '-acodec',
        'copy',
        // Attempt to move the moov atom to the start of the file
        '-movflags',
        'faststart',
        outputPath,
      ]);

      return outputPath;
    } catch (error) {
      console.error('[recording-history] failed to repair recording', {filePath, error});
    }
  },
}];

const handleCorruptRecording = async (recording: ActiveRecording, reason: IncompleteReason, error: string) => {
  const options: any = {
    title: reason.title,
    detail: `${reason.detail} We were able to locate the file. Unfortunately, it appears to be corrupt.\n\n${error}`,
    cancelId: 0,
    defaultId: 2,
    buttons: [
      'Close',
      {
        label: 'Copy Error',
        action() {
          copyTextToClipboard(error).catch((copyError: unknown) => {
            console.error('Could not copy to the clipboard:', copyError);
          });
        },
      },
      {
        label: 'Show in Finder',
        action() {
          shell.showItemInFolder(recording.filePath);
        },
      },
    ],
  };

  const applicableErrors = knownErrors.filter(({test}) => test(error));

  if (applicableErrors.length === 0) {
    return windowManager.dialog?.open(options);
  }

  options.message = 'We can attempt to repair the recording.';
  options.defaultId = 3;
  options.buttons.push({
    label: 'Attempt to Fix',
    activeLabel: 'Attempting to Fix…',
    async action(_: any, updateUi: any) {
      for (const {fix} of applicableErrors) {
        const outputPath = await fix(recording.filePath);

        if (outputPath) {
          addRecording({
            filePath: outputPath,
            name: recording.name,
            date: new Date().toISOString(),
          });

          return updateUi({
            message: 'The recording was successfully repaired.',
            defaultId: 2,
            buttons: [
              'Close',
              {
                label: 'Show in Finder',
                action() {
                  shell.showItemInFolder(outputPath);
                },
              },
              {
                label: 'Show in Editor',
                action: async () => Video.getOrCreate({filePath: outputPath, title: recording.name}).openEditorWindow(),
              },
            ],
          });
        }
      }

      return updateUi({
        message: 'Ture was unable to repair the recording.',
        defaultId: 2,
        buttons: [
          'Close',
          {
            label: 'Copy Error',
            action() {
              copyTextToClipboard(error).catch((copyError: unknown) => {
                console.error('Could not copy to the clipboard:', copyError);
              });
            },
          },
          {
            label: 'Show in Finder',
            action() {
              shell.showItemInFolder(recording.filePath);
            },
          },
        ],
      });
    },
  });

  return windowManager.dialog?.open(options);
};

// A new recording can start while the user is still asked about the previous one. Don't forget the new one.
const forgetActiveRecording = ({filePath}: ActiveRecording) => {
  if (recordingHistory.get('activeRecording')?.filePath === filePath) {
    recordingHistory.delete('activeRecording');
  }
};

// Offers the active recording after its recorder failed. Unlike after a crash of Ture, the plugins'
// didStopRecording hook runs as usual, so this doesn't call their cleanUp.
export const offerCutOffRecording = async () => {
  const activeRecording = recordingHistory.get('activeRecording');

  if (!activeRecording) {
    return;
  }

  await offerIncompleteRecording(activeRecording, recorderFailed);
  forgetActiveRecording(activeRecording);
};

export const hasActiveRecording = async () => {
  const activeRecording = recordingHistory.get('activeRecording');

  if (activeRecording) {
    await handleIncompleteRecording(activeRecording);
    forgetActiveRecording(activeRecording);
    return true;
  }

  return false;
};
