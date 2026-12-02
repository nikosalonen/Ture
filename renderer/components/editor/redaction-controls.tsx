import {minimumRedactionStrength} from 'common/types';
import {redactionModes} from '../../utils/redaction';
import RedactionContainer from './redaction-container';

const RedactionControls = () => {
  const {
    redactions, isRedacting, setIsRedacting, mode, setMode, strength, setStrength, clear,
  } = RedactionContainer.useContainer();

  return (
    <div className='redaction-controls'>
      <button
        type='button'
        className={isRedacting ? 'selected' : undefined}
        aria-pressed={isRedacting}
        title='Hide areas of the video, such as passwords or messages, in every frame (Esc to finish)'
        onClick={() => {
          setIsRedacting(!isRedacting);
        }}
      >
        {redactions.length > 0 ? `Redact (${redactions.length})` : 'Redact'}
      </button>
      {isRedacting && (
        <>
          <div className='modes' role='group' aria-label='How new areas are hidden'>
            {redactionModes.map(option => (
              <button
                key={option.value}
                type='button'
                className={mode === option.value ? 'selected' : undefined}
                aria-pressed={mode === option.value}
                title={option.title}
                onClick={() => {
                  setMode(option.value);
                }}
              >
                {option.label}
              </button>
            ))}
          </div>
          {mode !== 'box' && (
            <label>
              <span>Strength</span>
              <input
                type='range'
                min={minimumRedactionStrength}
                max='48'
                // Only even sizes, since ffmpeg rounds odd block sizes down to even on most videos.
                step='2'
                value={strength}
                onChange={event => {
                  setStrength(Number(event.target.value));
                }}
              />
            </label>
          )}
          {redactions.length > 0 && <button type='button' title='Remove every hidden area' onClick={clear}>Clear</button>}
        </>
      )}
      <style jsx>{`
        .redaction-controls {
          align-items: center;
          display: flex;
          gap: 8px;
        }

        .modes {
          display: flex;
          gap: 2px;
        }

        button {
          background: #303030;
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 4px;
          color: #fff;
          font-size: 11px;
          padding: 4px 8px;
          -webkit-app-region: no-drag;
        }

        button.selected {
          background: linear-gradient(135deg, #7458ff, #4c80ee);
          border-color: rgba(255, 255, 255, 0.45);
        }

        label {
          align-items: center;
          color: #aaa;
          display: flex;
          font-size: 10px;
          gap: 4px;
        }

        input {
          width: 68px;
          -webkit-app-region: no-drag;
        }
      `}</style>
    </div>
  );
};

export default RedactionControls;
