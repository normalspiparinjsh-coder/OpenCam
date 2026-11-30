// Light/dark theme: saved choice, else follows the system.
(function () {
  const saved = localStorage.getItem('opencam.theme');
  const sys = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  document.documentElement.dataset.theme = saved || sys;
})();
function toggleTheme() {
  const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = t;
  localStorage.setItem('opencam.theme', t);
  return t;
}
function themeButton(el) {
  const paint = () => { el.innerHTML = icon(document.documentElement.dataset.theme === 'light' ? 'moon' : 'sun', 17); };
  el.title = 'Switch light / dark';
  el.onclick = () => { toggleTheme(); paint(); };
  paint();
}
