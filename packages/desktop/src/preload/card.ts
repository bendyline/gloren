import { CARD_CHANNELS, type CardHost, type CardShown } from '@bendyline/gloren';
import { contextBridge, ipcRenderer } from 'electron';

/** All that a card can do. It has no way to the profile, the tabs or the models. */
const host: CardHost = {
  onShow(listener) {
    ipcRenderer.on(CARD_CHANNELS.show, (_event, shown: CardShown) => listener(shown));
    void ipcRenderer.invoke(CARD_CHANNELS.ready);
  },
  sized: (height) => ipcRenderer.invoke(CARD_CHANNELS.sized, height),
  press: (press) => ipcRenderer.invoke(CARD_CHANNELS.press, press),
};

contextBridge.exposeInMainWorld('glorenCard', host);
