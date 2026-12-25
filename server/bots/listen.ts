import { COLORS } from '../../shared/colors';

/** What a bot gets out of a line of chat, whoever (person or bot) typed it. */
export type Heard =
  | { k: 'accuse'; who: string; /** Claims to have seen a kill, a vent or a shapeshift. */ witness: 'kill' | 'vent' | 'shift' | null }
  | { k: 'clear'; who: string }
  | { k: 'with'; who: string }
  | { k: 'askWhere'; who: string | null }
  | { k: 'askWhy'; who: string }
  | { k: 'body'; room: string }
  | { k: 'self'; room: string }
  | { k: 'saw'; who: string; room: string }
  | { k: 'engineer' }
  | { k: 'skip' };

export interface Listener {
  players: readonly { id: string; name: string; color: number; dead: boolean }[];
  rooms: readonly { id: string; name: string }[];
  /** Who was found dead, if that's what the meeting is about. */
  victim: string | null;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const plain = (s: string) => s.toLowerCase().replace(/['’`]/g, '');

/** Short names people type for rooms. */
const NICKNAMES: Record<string, string[]> = {
  cafeteria: ['cafe', 'caf', 'cafeteria'], electrical: ['elec', 'electric', 'electrical'], medbay: ['med', 'med bay', 'medbay'],
  navigation: ['nav', 'navigation'], communications: ['comms', 'communications'], laboratory: ['lab', 'laboratory'],
  decontamination: ['decon', 'decontamination'], o2: ['o2', 'oxygen'], 'upper engine': ['upper engine', 'upper'], 'lower engine': ['lower engine', 'lower'],
  security: ['security', 'sec', 'cams'], specimen: ['specimen'], launchpad: ['launch', 'launchpad'], 'boiler room': ['boiler', 'boiler room'],
};

function find(text: string, words: { id: string; word: string }[]): { id: string; at: number }[] {
  const hits: { id: string; at: number; len: number }[] = [];
  for (const { id, word } of words) {
    if (!text.includes(word)) continue;
    const re = new RegExp(`(?<![a-z0-9])${esc(word)}(?![a-z0-9])`, 'g');
    for (let m = re.exec(text); m; m = re.exec(text)) hits.push({ id, at: m.index, len: word.length });
  }
  // The longest match wins where two overlap.
  hits.sort((a, b) => b.len - a.len);
  const out: typeof hits = [];
  for (const h of hits) if (!out.some((o) => h.at < o.at + o.len && o.at < h.at + h.len)) out.push(h);
  return out.sort((a, b) => a.at - b.at).map(({ id, at }) => ({ id, at }));
}

const SAW_KILL = /\b(kill|killed|kills|killing|murdered|stabbed)\b/;
const SAW_VENT = /\b(vent|vents|vented|venting)\b/;
const SAW_SHIFT = /\b(shift|shifted|shifting|shapeshift|shapeshifted|shapeshifter|morphed)\b/;
const SUS = /\b(sus|suspicious|vote|voting|votes|impostor|imposter|imp|fak(e|ing|ed)|lying|liar|lie|lied|frame|weird|dont trust|following|chasing|guess is|think its|makes sense|agreed|going|it was|by the body|near the body|near it|next to the body|right there|standing by|has to be|right before)\b/;
const CLEAR = /\b(not|isnt|wasnt|didnt|cant be|clear|cleared|safe|innocent|trust|vouch|legit|scan|scanned|good)\b/;
const WITH_ME = /\b(with me|i was with|we were|and me|me and)\b/;
const SELF = /\b(i was|im|i am|was|me|doing|been|we were|we)\b/;
const BODY = /\b(body|dead|found|died|report|reported)\b/;

/** Pick the meaning out of one chat message. */
export function listen(raw: string, speaker: string, l: Listener): Heard[] {
  const out: Heard[] = [];
  const names: { id: string; word: string }[] = [];
  const taken = new Set(l.players.map((p) => plain(p.name)));
  for (const p of l.players) {
    names.push({ id: p.id, word: plain(p.name) });
    const c = plain(COLORS[p.color]?.name ?? '');
    if (c && !taken.has(c)) names.push({ id: p.id, word: c });
  }
  const rooms = l.rooms.flatMap((r) => (NICKNAMES[plain(r.name)] ?? [plain(r.name)]).map((word) => ({ id: r.id, word })));
  const alive = (id: string) => l.players.some((p) => p.id === id && !p.dead);

  // Each part of a sentence stands on its own: "found nova in admin, rex was right there".
  const text = plain(raw).slice(0, 200).replace(/\b(lol|tbh|ngl|fr|lmao|bro|guys|ok so)\b/g, ' ');
  const clauses = text.match(/[^,.;!?]+[?!]?|\?/g) ?? [];
  let lastNamed: string | null = null;
  for (const c of clauses) {
    const asking = c.endsWith('?') || /^\s*(where|why|who|any proof|location)\b/.test(c);
    const who = find(c, names);
    const at = find(c, rooms);
    const room = at[0]?.id ?? null;
    const living = who.filter((w) => alive(w.id) && w.id !== speaker);
    const first = living[0]?.id ?? null;

    if (/\b(im|i am|me) (the |an )?engineer\b/.test(c)) {
      out.push({ k: 'engineer' });
      continue;
    }
    if (/\b(where|location|wya)\b/.test(c) && !room) {
      out.push({ k: 'askWhere', who: first ?? (/\b(you|u)\b/.test(c) ? lastNamed : null) });
      lastNamed = first ?? lastNamed;
      continue;
    }
    if (asking && first && !room) {
      out.push({ k: 'askWhy', who: first });
      lastNamed = first;
      continue;
    }
    if (first && /\b(werent|wasnt|not) with (me|them)\b/.test(c)) {
      out.push({ k: 'accuse', who: first, witness: null });
      continue;
    }
    if (/\bskip/.test(c) && !/\b(cant|dont|if we)\b/.test(c) && !first) {
      out.push({ k: 'skip' });
      continue;
    }

    const kill = SAW_KILL.exec(c);
    const clearing = CLEAR.test(c) && !/\b(dont trust|didnt report|not sure)\b/.test(c);
    if (!clearing && (first || kill)) {
      // "Rex killed Nova": whoever comes before the verb did it. "Its Rex! killed Nova": still Rex.
      const before = kill && who.filter((w) => w.at < kill.index).pop();
      const doer: string | null = kill ? before?.id ?? lastNamed : first;
      const witness = kill ? 'kill' : SAW_VENT.test(c) ? 'vent' : SAW_SHIFT.test(c) ? 'shift' : null;
      if (witness && doer && alive(doer) && doer !== speaker) {
        out.push({ k: 'accuse', who: doer, witness });
        lastNamed = doer;
        continue;
      }
    }
    if (first && WITH_ME.test(c)) {
      for (const w of living) out.push({ k: 'with', who: w.id });
      if (room) out.push({ k: 'self', room });
      continue;
    }
    if (first && /\b(lying|liar|lie|said)\b/.test(c)) {
      out.push({ k: 'accuse', who: first, witness: null });
      lastNamed = first;
      continue;
    }
    if (first && clearing) {
      out.push({ k: 'clear', who: first });
      lastNamed = first;
      continue;
    }
    // "last i saw Nova they were with Rex"
    const withVictim = l.victim !== null && who.some((w) => w.id === l.victim) && first !== null && first !== l.victim;
    if (first && (SUS.test(c) || withVictim || /^\s*(its|it is) /.test(c) || c.trim() === plain(l.players.find((p) => p.id === first)!.name))) {
      out.push({ k: 'accuse', who: first, witness: null });
      if (room) out.push({ k: 'saw', who: first, room });
      lastNamed = first;
      continue;
    }
    if (!first && !room && lastNamed && /\b(sus|suspicious|lying)\b/.test(c) && !clearing) {
      out.push({ k: 'accuse', who: lastNamed, witness: null });
      continue;
    }
    if (room) {
      if (first) lastNamed = first;
      if (first) out.push({ k: 'saw', who: first, room });
      else if (BODY.test(c) || who.some((w) => w.id === l.victim)) out.push({ k: 'body', room });
      else if (SELF.test(c) || c.trim().split(/\s+/).length <= 3) out.push({ k: 'self', room });
      continue;
    }
    if (first) lastNamed = first;
  }
  return out;
}
