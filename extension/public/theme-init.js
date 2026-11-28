// Runs before first paint (a blocking script in <head>) so a forced light or dark theme never flashes
// the system one. lib/theme.ts keeps this localStorage mirror in step with chrome.storage.
try {
  var t = localStorage.getItem('branchlens.theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch (e) {
  // No mirror: the page starts in the system theme and lib/theme.ts corrects it.
}
