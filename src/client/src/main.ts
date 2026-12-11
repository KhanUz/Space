// The entry. Every page is the wall.
export {};
if (window.location.search.includes('view=')) {
  // Left from an older address someone may still have open: the plain
  // wall, without the query, rather than a dead end.
  window.location.replace(window.location.pathname);
} else {
  const { main } = await import('./wall-entry');
  main();
}
