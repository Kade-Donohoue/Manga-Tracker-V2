// ?theme=<name> loads theme-<name>.css on top of the page's own styles (render.sh uses this).
const theme = new URLSearchParams(location.search).get('theme');
if (theme) {
  document.write(`<link rel="stylesheet" href="theme-${theme}.css">`);
  document.documentElement.dataset.theme = theme;
}
