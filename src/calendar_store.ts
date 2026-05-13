import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface Slot { start: string; end: string }
export interface Meeting { id: string; title: string; attendees: string[]; slot: Slot }
export interface Conflict { meetingId: string; detail: string; recordedAt: string }
export interface CalendarSnapshot {
  busy: Record<string, Slot[]>;
  meetings: Meeting[];
  conflicts: Conflict[];
}

const DEFAULT_PATH = ".demo/calendar.json";

function seed(): CalendarSnapshot {
  // One week of Jane availability with two pre-booked busy blocks.
  const monday = nextMondayMidnightUTC();
  return {
    busy: {
      jane: [
        { start: addHours(monday, 9), end: addHours(monday, 10) },
        { start: addHours(monday, 14 + 24), end: addHours(monday, 15 + 24) },
      ],
    },
    meetings: [],
    conflicts: [],
  };
}

export class CalendarStore {
  constructor(private readonly path: string = DEFAULT_PATH) {}

  load(): CalendarSnapshot {
    if (!existsSync(this.path)) {
      const seeded = seed();
      this.save(seeded);
      return seeded;
    }
    return JSON.parse(readFileSync(this.path, "utf8")) as CalendarSnapshot;
  }

  save(snap: CalendarSnapshot): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(snap, null, 2));
  }

  reset(): void {
    this.save(seed());
  }
}

function nextMondayMidnightUTC(): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  const offset = (1 - d.getUTCDay() + 7) % 7 || 7;
  d.setUTCDate(d.getUTCDate() + offset);
  return d;
}

function addHours(base: Date, hours: number): string {
  return new Date(base.getTime() + hours * 3600_000).toISOString();
}
