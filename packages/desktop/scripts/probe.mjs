// Asks a page inside Gloren what it can do, and prints a table for docs/browser-capabilities.md.
// It starts Gloren with an empty profile. Run `pnpm build` first.
import { launch, newFolder, removeFolder } from '../e2e/launch.ts';
import { startSite } from '../e2e/site.ts';

const folder = await newFolder();
const site = await startSite();
const gloren = await launch(folder);
try {
  await gloren.go(`${site.host}/storage`);
  const page = await gloren.page(`${site.url}/storage`);
  const found = await page.evaluate(async () => {
    const soon = (promise) =>
      Promise.race([
        promise.then(String, (error) => `${error.name}: ${error.message}`),
        new Promise((done) => setTimeout(done, 4000, 'no answer')),
      ]);
    const video = document.createElement('video');
    const plays = (type) => video.canPlayType(type) || 'no';
    const drm = (system) =>
      soon(
        navigator
          .requestMediaKeySystemAccess(system, [
            {
              initDataTypes: ['cenc'],
              videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }],
            },
          ])
          .then(() => 'yes'),
      );
    const has = (object, name) => (object && name in object ? 'present' : 'absent');
    const permission = (name) =>
      soon(navigator.permissions.query({ name }).then(({ state }) => state));
    const credential = window.PublicKeyCredential;
    return {
      'H.264 video': plays('video/mp4; codecs="avc1.640028"'),
      'AAC audio': plays('audio/mp4; codecs="mp4a.40.2"'),
      'HEVC video': plays('video/mp4; codecs="hvc1.1.6.L93.B0"'),
      'AV1 video': plays('video/mp4; codecs="av01.0.05M.08"'),
      'DRM: Widevine': await drm('com.widevine.alpha'),
      'DRM: Clear Key': await drm('org.w3.clearkey'),
      WebAuthn: has(window, 'PublicKeyCredential'),
      'WebAuthn: built-in reader (Windows Hello, Touch ID)': credential
        ? await soon(credential.isUserVerifyingPlatformAuthenticatorAvailable())
        : 'absent',
      'WebAuthn: passkeys in the address or name field': credential
        ? await soon(credential.isConditionalMediationAvailable())
        : 'absent',
      'WebAuthn: what the client says': credential?.getClientCapabilities
        ? await soon(credential.getClientCapabilities().then((all) => JSON.stringify(all)))
        : 'absent',
      'Federated sign-in (FedCM)': has(window, 'IdentityCredential'),
      'Notification.permission, never asked': Notification.permission,
      'permissions.query(notifications), never asked': await permission('notifications'),
      'permissions.query(geolocation), never asked': await permission('geolocation'),
      'Push messages': await soon(
        navigator.serviceWorker
          .register('/worker.js')
          .then(() => navigator.serviceWorker.ready)
          .then(async (worker) => {
            const keys = await crypto.subtle.generateKey(
              { name: 'ECDSA', namedCurve: 'P-256' },
              true,
              ['sign', 'verify'],
            );
            const applicationServerKey = await crypto.subtle.exportKey('raw', keys.publicKey);
            return worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
          }),
      ),
      'Payment Request': has(window, 'PaymentRequest'),
      WebGPU: navigator.gpu
        ? await soon(navigator.gpu.requestAdapter().then((adapter) => (adapter ? 'yes' : 'no')))
        : 'absent',
      WebGL2: document.createElement('canvas').getContext('webgl2') ? 'yes' : 'no',
      WebRTC: has(window, 'RTCPeerConnection'),
      'Speech recognition': has(window, 'webkitSpeechRecognition'),
      'Voices to read aloud': await soon(
        new Promise((done) => {
          const count = () => speechSynthesis.getVoices().length;
          if (count() > 0) done(count());
          speechSynthesis.onvoiceschanged = () => done(count());
        }),
      ),
      'File pickers': has(window, 'showOpenFilePicker'),
      'Private file system': await soon(navigator.storage.getDirectory().then(() => 'yes')),
      'Storage quota': await soon(
        navigator.storage.estimate().then(({ quota }) => `${Math.round(quota / 1e9)} GB`),
      ),
      'Persistent storage': await soon(navigator.storage.persist()),
      'Web Share': has(navigator, 'share'),
      'Document picture-in-picture': has(window, 'documentPictureInPicture'),
      'window.prompt()': (() => {
        try {
          return `returned ${window.prompt('?')}`;
        } catch (error) {
          return `${error.name}: ${error.message}`;
        }
      })(),
      'window.chrome': has(window, 'chrome'),
      'PDF viewer': String(navigator.pdfViewerEnabled),
      'navigator.languages': navigator.languages.join(', '),
      'Chromium’s own AI (LanguageModel)': window.LanguageModel
        ? await soon(window.LanguageModel.availability())
        : 'absent',
    };
  });
  for (const [name, value] of Object.entries(found)) console.log(`${name.padEnd(56)} ${value}`);
} finally {
  await gloren.close();
  site.close();
  await removeFolder(folder);
}
