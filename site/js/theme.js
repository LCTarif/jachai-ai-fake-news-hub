/* Apply the saved light or dark theme before the page paints, so there is no flash. */
(function () {
  try {
    if (localStorage.getItem('jachai:theme') === 'dark') document.documentElement.setAttribute('data-theme', 'dark');
  } catch (e) { /* storage blocked: stay light */ }
})();
