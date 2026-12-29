import type { DiffFile } from '@crewfloor/shared';
import { createHighlighterCore, type HighlighterCore, type LanguageInput } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import dark from 'shiki/themes/github-dark-default.mjs';
import light from 'shiki/themes/github-light-default.mjs';
import { bare, type FileTokens, type Token } from './diff-tokens';

// One chunk per language, loaded when a file of it is opened.
const LANGUAGES: Record<string, LanguageInput> = {
  apex: () => import('shiki/langs/apex.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  dart: () => import('shiki/langs/dart.mjs'),
  docker: () => import('shiki/langs/docker.mjs'),
  dotenv: () => import('shiki/langs/dotenv.mjs'),
  elixir: () => import('shiki/langs/elixir.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  graphql: () => import('shiki/langs/graphql.mjs'),
  hcl: () => import('shiki/langs/hcl.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  ini: () => import('shiki/langs/ini.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsonc: () => import('shiki/langs/jsonc.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  less: () => import('shiki/langs/less.mjs'),
  lua: () => import('shiki/langs/lua.mjs'),
  make: () => import('shiki/langs/make.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  mdx: () => import('shiki/langs/mdx.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  powershell: () => import('shiki/langs/powershell.mjs'),
  proto: () => import('shiki/langs/proto.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  r: () => import('shiki/langs/r.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  scala: () => import('shiki/langs/scala.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
};

/** Extensions that are not the language's own name. */
const EXTENSIONS: Record<string, string> = {
  // Salesforce: Apex, then Visualforce and Aura markup.
  cls: 'apex',
  trigger: 'apex',
  page: 'html',
  component: 'html',
  cmp: 'html',
  app: 'html',
  evt: 'html',
  h: 'c',
  cc: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  ex: 'elixir',
  exs: 'elixir',
  gql: 'graphql',
  tf: 'hcl',
  htm: 'html',
  js: 'javascript',
  cjs: 'javascript',
  mjs: 'javascript',
  kt: 'kotlin',
  kts: 'kotlin',
  md: 'markdown',
  ps1: 'powershell',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  ts: 'typescript',
  cts: 'typescript',
  mts: 'typescript',
  svg: 'xml',
  yml: 'yaml',
};

/** The language of a file by its name, or null when it is shown plain. */
export function languageOf(path: string): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  if (/^(dockerfile|containerfile)(\.|$)/.test(name)) return 'docker';
  if (name === 'makefile') return 'make';
  if (/^\.env(\.|$)/.test(name)) return 'dotenv';
  if (/^(tsconfig.*|\.eslintrc|\.prettierrc|\.forceignore)\.json$/.test(name)) return 'jsonc';
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  const extension = name.slice(dot + 1);
  const language = Object.hasOwn(EXTENSIONS, extension) ? EXTENSIONS[extension]! : extension;
  return Object.hasOwn(LANGUAGES, language) ? language : null;
}

/** Colouring runs in the page, so a file over this many characters stays plain. */
const MAX_CHARS = 300_000;
const MAX_LINE = 2000;

let core: Promise<HighlighterCore> | undefined;
const highlighter = () =>
  (core ??= createHighlighterCore({
    themes: [light, dark],
    langs: [],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  }));

/**
 * Colours a file's lines, or null when it stays plain (unknown language or too large). Each hunk is
 * read twice, as it was before and as it is after, so a removed line never breaks the added one.
 */
export async function highlightFile(file: DiffFile): Promise<FileTokens | null> {
  const lang = languageOf(file.path);
  if (!lang) return null;
  let size = 0;
  for (const h of file.hunks) for (const l of h.lines) size += l.text.length;
  if (size > MAX_CHARS) return null;
  const shiki = await highlighter();
  await shiki.loadLanguage(LANGUAGES[lang]!);
  return file.hunks.map(({ lines }) => {
    const out: (Token[] | undefined)[] = [];
    // The new side comes last: a context line takes its colours.
    for (const side of ['del', 'add'] as const) {
      if (side === 'del' && !lines.some((l) => l.kind === 'del')) continue;
      const at = lines.flatMap((l, i) => (l.kind === side || l.kind === 'ctx' ? [i] : []));
      const { tokens } = shiki.codeToTokens(at.map((i) => bare(lines[i]!.text)).join('\n'), {
        lang,
        themes: { light: 'github-light-default', dark: 'github-dark-default' },
        defaultColor: 'light-dark()',
        tokenizeMaxLineLength: MAX_LINE,
      });
      at.forEach((i, n) => {
        out[i] = tokens[n]?.map((t) => ({ text: t.content, color: t.htmlStyle?.color }));
      });
    }
    return out;
  });
}
