import type { Rng } from '../../shared/rng';

export const BOT_NAMES = [
  'Pip', 'Nova', 'Bolt', 'Echo', 'Juno', 'Rex', 'Mochi', 'Ziggy', 'Luna', 'Taco',
  'Pixel', 'Nugget', 'Sprout', 'Biscuit', 'Wally', 'Pebble', 'Comet', 'Waffle',
];

/** What makes one bot play differently from the next. Kept for as long as the bot is in the room. */
export interface Persona {
  /** Multiplies the time spent on mini-games and pauses. */
  pace: number;
  /** Ms to react to something surprising. */
  reaction: number;
  /** 0-1: how much they say in meetings. */
  talk: number;
  /** 0-1: how readily they believe accusations and vote. */
  trigger: number;
  /** 0-1: sticks with others when it's dangerous. */
  social: number;
  /** 0-1: takes chances as an impostor. */
  bold: number;
  /** 0-1: goes to look at the cameras. */
  watcher: number;
  /** How they type. */
  style: 'plain' | 'lazy' | 'neat' | 'chatty';
}

export function makePersona(rng: Rng): Persona {
  const styles: Persona['style'][] = ['plain', 'plain', 'lazy', 'neat', 'chatty'];
  return {
    pace: 0.75 + rng() * 0.6,
    reaction: 250 + rng() * 500,
    talk: rng(),
    trigger: rng(),
    social: rng(),
    bold: rng(),
    watcher: rng(),
    style: styles[Math.floor(rng() * styles.length)],
  };
}
