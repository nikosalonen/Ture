import sinon from 'sinon';

export const hasMicrophoneAccess = () => true;
export const ensureMicrophonePermissions = sinon.fake.resolves(true);
export const ensureScreenCapturePermissions = sinon.fake.resolves(true);
export const openSystemPreferences = sinon.fake();
