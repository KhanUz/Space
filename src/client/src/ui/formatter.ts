// The heavy half of the formatter: Prettier in its browser build, with
// the parsers the wall's languages need, and the shader language as a
// plugin (prettier-plugin-glsl). Lives in its own chunk, fetched the
// first time a format button is pressed (format.ts).
//
// A formatter that cannot make sense of the code hands it back the way
// it came: formatting is a nicety, never a change.

import { format as prettierFormat } from 'prettier/standalone';
import type { Plugin } from 'prettier';
import pluginBabel from 'prettier/plugins/babel';
import parserEstree from 'prettier/plugins/estree';
import pluginPostcss from 'prettier/plugins/postcss';
import pluginHtml from 'prettier/plugins/html';
import * as glslPlugin from 'prettier-plugin-glsl';

const plugins: Plugin[] = [pluginBabel, parserEstree, pluginPostcss, pluginHtml, glslPlugin as unknown as Plugin];

/** One language of the wall: what its box asks Prettier for. */
const BY_KIND = {
  html: { parser: 'html' },
  css: { parser: 'css' },
  glsl: { parser: 'glsl-parser' },
} as const;

export type FormatKind = keyof typeof BY_KIND;

/** Format one piece of code of a kind, or hand it back unchanged. */
export async function formatCode(kind: FormatKind, code: string): Promise<string> {
  if (code.trim() === '') return code;
  try {
    return (await prettierFormat(code, {
      ...BY_KIND[kind],
      plugins,
      tabWidth: 2,
      printWidth: 90,
      semi: false,
      singleQuote: false,
      bracketSameLine: false,
      endWithNewline: false,
    })).replace(/\n+$/, (m) => (code.endsWith('\n') ? m : ''));
  } catch {
    return code; // a formatter never makes the code worse than it was
  }
}
