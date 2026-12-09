// The entry. A page opened with ?view=<card> shows one card fullscreen
// and nothing else (see view.ts); every other page is the wall.
export {};
if (window.location.search.includes('view=')) {
  await import('./view');
} else {
  const { main } = await import('./wall-entry');
  main();
}
