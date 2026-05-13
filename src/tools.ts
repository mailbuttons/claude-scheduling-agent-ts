import { randomUUID } from "node:crypto";
import { CalendarStore, type Slot } from "./calendar_store.js";

export interface ProposeArgs { attendees: string[]; durationMinutes: number; window: { from: string; to: string } }
export interface ConfirmArgs { slot: Slot; attendees: string[]; title: string }
export interface ConflictArgs { meetingId: string; detail: string }

export class Tools {
  constructor(private readonly store: CalendarStore = new CalendarStore()) {}

  read_calendar(attendee: string, range: { from: string; to: string }): { busy: Slot[] } {
    const snap = this.store.load();
    const busy = (snap.busy[attendee.toLowerCase()] ?? []).filter((s) =>
      s.start < range.to && s.end > range.from,
    );
    return { busy };
  }

  propose_meeting(args: ProposeArgs): { slot: Slot | null } {
    const snap = this.store.load();
    const windowStart = new Date(args.window.from).getTime();
    const windowEnd = new Date(args.window.to).getTime();
    const durationMs = args.durationMinutes * 60_000;
    const allBusy = args.attendees.flatMap((a) => snap.busy[a.toLowerCase()] ?? []);

    // Walk in 30-minute steps; first slot that doesn't overlap any busy block wins.
    for (let t = windowStart; t + durationMs <= windowEnd; t += 30 * 60_000) {
      const start = new Date(t).toISOString();
      const end = new Date(t + durationMs).toISOString();
      const conflicts = allBusy.some((b) => b.start < end && b.end > start);
      if (!conflicts) return { slot: { start, end } };
    }
    return { slot: null };
  }

  confirm_meeting(args: ConfirmArgs): { meetingId: string } {
    const snap = this.store.load();
    const id = randomUUID();
    snap.meetings.push({ id, title: args.title, attendees: args.attendees, slot: args.slot });
    for (const a of args.attendees) {
      const key = a.toLowerCase();
      snap.busy[key] = (snap.busy[key] ?? []).concat([args.slot]);
    }
    this.store.save(snap);
    return { meetingId: id };
  }

  ingest_conflict_notice(args: ConflictArgs): { recorded: true } {
    const snap = this.store.load();
    snap.conflicts.push({ ...args, recordedAt: new Date().toISOString() });
    this.store.save(snap);
    return { recorded: true };
  }
}
