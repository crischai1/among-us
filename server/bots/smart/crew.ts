import { BotBrain } from '../BotBrain';
import type { SmartMemory } from './memory';

/** How a smart bot gets around the ship as a crewmate (and as a ghost). */
export class SmartCrew extends BotBrain {
  declare mem: SmartMemory;
}
