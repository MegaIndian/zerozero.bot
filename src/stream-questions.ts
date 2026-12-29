import { streamLines, type SpeechScope } from './voice.ts';
import { findBanned } from './banned-words.ts';

const words = (s: string) => s.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}_]+/gu) ?? [];
const stop = new Set('a an the was were is did do does you i he she they it to in on of and about say said what when how who where why which zero stream streams'.split(' '));
const privateText = /@|https?:|www\.|\b(?:password|address|phone|secret|token|email|ip|key|contact|private|discord|doxx?)\b|\d(?:[ ().+-]*\d){6}|[\w-]{32,}/i;
export const unsafe = (s: string) => privateText.test(s) || !!findBanned(s);

export function countWord(q: string) {
  const m = q.trim().match(/^(?:count(?: the word)?|how many times (?:did|has|have) [\p{L}\p{N}_ ]{1,50}? (?:say|said|use|used|mention|mentioned)(?: the word)?|how often did [\p{L}\p{N}_ ]{1,50}? say)\s+["'“‘]?([\p{L}\p{M}\p{N}_]{1,48})["'”’]?(?: (?:across|in|on) all (?:recorded )?streams)?[?.!]*$/iu);
  return m && words(m[1])[0];
}

// The model selects supporting evidence. Only text actually recorded can reach chat.
export async function transcriptAnswer(question: string, scope: SpeechScope, valid: () => boolean,
  select: (data: string) => Promise<any>) {
  if (!question.trim() || question.length > 500 || unsafe(question)) throw new Error('Try a short, public stream question.');
  const target = countWord(question);
  if (!target && /^(count\b|how many times|how often)/i.test(question)) return 'For an exact word count, try “count hello”.';
  const terms = [...new Set(words(question).filter(w => !stop.has(w)))];
  const streams = new Set<string>();
  const matches: { score: number; at: string; excerpt: string }[] = [];
  let count = 0;
  for await (const line of streamLines(scope)) {
    streams.add(line.stream);
    const tokens = words(line.text);
    if (target) {
      for (const token of tokens) if (token === target) count++;
      continue;
    }
    const score = terms.filter(w => tokens.includes(w)).length;
    if (!score || line.text.length > 260 || unsafe(line.text)) continue;
    matches.push({ score, at: new Date(line.t).toISOString(), excerpt: line.text });
    matches.sort((a, b) => b.score - a.score || b.at.localeCompare(a.at));
    matches.length = Math.min(matches.length, 12);
  }
  if (!valid()) throw new Error('Transcript settings changed.');
  if (!streams.size) return 'No live speech recorded for questions on this channel yet.';
  const coverage = streams.size + ' recorded stream' + (streams.size === 1 ? '' : 's') + ' (partial, speakers unknown)';
  if (target) return '“' + target + '” appears ' + count + (count === 1 ? ' time' : ' times') + ' in the transcript across ' + coverage + '.';
  if (matches.length) {
    const r = await select(JSON.stringify({ question, matches: matches.map((m, i) => ({ source: i + 1, at: m.at, excerpt: m.excerpt })) }));
    if (!valid()) throw new Error('Transcript settings changed.');
    if (Number.isInteger(r?.source) && Object.keys(r).length === 1 && r.source > 0 && r.source <= matches.length) {
      const item = matches[r.source - 1];
      if (!unsafe(item.excerpt)) return 'Transcript ' + item.at.slice(0, 19).replace('T', ' ') + ' UTC, speaker unknown: “' + item.excerpt + '”';
    }
  }
  return 'No clear answer found in ' + coverage + '.';
}
