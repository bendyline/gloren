// Runs inside Gloren before its own code, when tests open it on somebody's desktop. The windows are
// real and get drawn, but nobody sees them, no click lands on them, and they never take the keyboard.
const { BaseWindow, app } = require('electron');

// Otherwise Chromium stops drawing a page that is behind other windows, and a test waits for it.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const { showInactive } = BaseWindow.prototype;
BaseWindow.prototype.showInactive = function () {
  // Focus on a page would bring its window to the front, too. This has to come before the window
  // shows: later, it would hand the keyboard to whichever window is next.
  this.setFocusable(false);
  this.setIgnoreMouseEvents(true);
  this.setOpacity(0);
  showInactive.call(this);
};
BaseWindow.prototype.show = BaseWindow.prototype.showInactive;
BaseWindow.prototype.focus = () => {};
