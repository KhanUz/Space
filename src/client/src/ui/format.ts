// Prettify the three languages the wall takes from the user: HTML, CSS
// and the shader language. Prettier does the work, in its browser build —
// the standalone bundles with the parsers it needs, and the shader
// language comes as a plugin that reads GLSL (prettier-plugin-glsl).
//
// The wall's code is the wrapper's concern, not Prettier's: a line of
// "---" splits one shaders box into several shaders (shaders.ts), so each
// part is formatted alone and the separators are put back byte for byte.
//
// A formatter that cannot make sense of the code hands it back the way
// it came: formatting is a nicety, never a change.
//
// Prettier is a big library, so it is a lazy import: nothing of it goes
// over the wire until a format button is pressed for the first time.
// What comes back is the module of this file the code box waits on.

export type FormatKind = 'html' | 'css' | 'glsl';

/** The once-loaded module; nothing loads until the first format. */
let lazy: Promise<{
  formatCode(kind: FormatKind, code: string): Promise<string>;
}> | null = null;

/** The formatter, loaded from its own chunk on the first ask. */
const load = (): typeof lazy & { then(...a: never[]): unknown } => (lazy ??= import('./formatter'));

/** Format one piece of code of a kind, or hand it back unchanged. */
export async function formatCode(kind: FormatKind, code: string): Promise<string> {
  return (await load()).formatCode(kind, code);
}
