// The app changes only the part after the #, so the page stays and its text changes.
const show = () => {
  const status = document.getElementById('status');
  if (status) status.textContent = decodeURIComponent(location.hash.slice(1));
};
addEventListener('hashchange', show);
show();

export {};
