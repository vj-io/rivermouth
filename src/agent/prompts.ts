/** Reads what the models are told from prompts/*.md, so the words can be changed without touching code. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The text under one `## heading`, with its {{NAMES}} filled in. */
export function prompt(file: 'triage' | 'investigate' | 'compose' | 'classify-reply', heading: string, fill: Record<string, string> = {}): string {
  const all = `\n${readFileSync(join(process.cwd(), 'prompts', `${file}.md`), 'utf8')}`;
  const part = all.split(/\n## /).find((s) => s.startsWith(`${heading}\n`));
  if (!part) throw new Error(`prompts/${file}.md has no "${heading}"`);
  return part.slice(heading.length).trim().replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    if (!(name in fill)) throw new Error(`prompts/${file}.md: nothing to fill in for ${name}`);
    return fill[name];
  });
}
