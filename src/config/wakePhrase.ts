export interface WakePhraseSettings {
  enabled: boolean;
  assistantName: string;
  aliases: string[];
  allowHeyPrefix: boolean;
  allowOkayPrefix: boolean;
}

export interface WakePhraseMatch {
  matched: boolean;
  command: string;
  matchedName: string | null;
}

export const DEFAULT_WAKE_PHRASE_SETTINGS: WakePhraseSettings = {
  enabled: false,
  assistantName: 'Jarvis',
  aliases: [],
  allowHeyPrefix: true,
  allowOkayPrefix: true,
};

const MAX_NAME_LENGTH = 40;
const MAX_ALIASES = 5;
const MAX_NAME_WORDS = 4;

/** Tokenizes speech while ignoring punctuation and normalizing case/diacritics. */
function getSpeechTokens(value: string): Array<{ value: string; start: number; end: number }> {
  const tokens: Array<{ value: string; start: number; end: number }> = [];
  const expression = /[\p{L}\p{N}]+/gu;

  for (const match of value.matchAll(expression)) {
    const token = match[0];
    const start = match.index ?? 0;
    tokens.push({
      value: token.normalize('NFKD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase(),
      start,
      end: start + token.length,
    });
  }

  return tokens;
}

function normalizeName(value: unknown): string {
  if (typeof value !== 'string') return '';
  const name = value.normalize('NFKC').trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);
  const tokens = getSpeechTokens(name);
  return tokens.length > 0 && tokens.length <= MAX_NAME_WORDS ? name : '';
}

/** Normalizes persisted settings so malformed browser storage cannot break voice capture. */
export function normalizeWakePhraseSettings(value: unknown): WakePhraseSettings {
  const source = value && typeof value === 'object'
    ? value as Record<string, unknown>
    : {};

  const assistantName = normalizeName(source.assistantName) || DEFAULT_WAKE_PHRASE_SETTINGS.assistantName;
  const primaryTokens = getSpeechTokens(assistantName).map((token) => token.value);
  const seen = new Set([primaryTokens.join(' ')]);
  const aliases: string[] = [];

  if (Array.isArray(source.aliases)) {
    for (const candidate of source.aliases) {
      const alias = normalizeName(candidate);
      if (!alias) continue;
      const key = getSpeechTokens(alias).map((token) => token.value).join(' ');
      if (seen.has(key)) continue;
      seen.add(key);
      aliases.push(alias);
      if (aliases.length >= MAX_ALIASES) break;
    }
  }

  return {
    enabled: source.enabled === true,
    assistantName,
    aliases,
    allowHeyPrefix: source.allowHeyPrefix !== false,
    allowOkayPrefix: source.allowOkayPrefix !== false,
  };
}

/**
 * Matches a configured name only at the beginning of a transcript.
 * The returned command preserves the original transcript's casing and punctuation.
 */
export function matchWakePhrase(
  transcript: string,
  settings: WakePhraseSettings
): WakePhraseMatch {
  const source = transcript.trimStart();
  const spokenTokens = getSpeechTokens(source);
  if (spokenTokens.length === 0) {
    return { matched: false, command: transcript.trim(), matchedName: null };
  }

  // Permit only opening punctuation before the first spoken word; other words must
  // never be skipped, otherwise an incidental name later in a sentence could activate Jarvis.
  if (!/^[\s"'“”‘’([{]*$/u.test(source.slice(0, spokenTokens[0].start))) {
    return { matched: false, command: transcript.trim(), matchedName: null };
  }

  const names = [settings.assistantName, ...settings.aliases]
    .map((name) => ({ name, tokens: getSpeechTokens(name).map((token) => token.value) }))
    .filter((entry) => entry.tokens.length > 0);
  const candidates = names.flatMap((entry) => {
    const phrases = [{ tokens: entry.tokens, name: entry.name }];
    if (settings.allowHeyPrefix) {
      phrases.push({ tokens: ['hey', ...entry.tokens], name: entry.name });
    }
    if (settings.allowOkayPrefix) {
      phrases.push({ tokens: ['okay', ...entry.tokens], name: entry.name });
    }
    return phrases;
  }).sort((left, right) => right.tokens.length - left.tokens.length);

  for (const candidate of candidates) {
    if (candidate.tokens.length > spokenTokens.length) continue;
    const isMatch = candidate.tokens.every((token, index) => token === spokenTokens[index].value);
    if (!isMatch) continue;

    const lastMatchedToken = spokenTokens[candidate.tokens.length - 1];
    const command = source
      .slice(lastMatchedToken.end)
      .replace(/^[\s,.:;!?…—–-]+/u, '')
      .trim();

    return { matched: true, command, matchedName: candidate.name };
  }

  return { matched: false, command: transcript.trim(), matchedName: null };
}
