import type { Project, RemovedSpan, Clip, Effect, SubtitleCue, Chapter, Touchpoint, ScriptSegment } from "@/lib/types";

/**
 * Taking footage out of a project, and putting it back.
 *
 * `project.removed` is the list of holes in the timeline, in source order. Each
 * hole says where it sits on the timeline (`at`) and how much recording it
 * skips (`len`). Playback and export only need those two numbers.
 *
 * To put a hole back the project also has to remember what lived inside it:
 * the steps, narration, captions, zooms and touchpoints that were cut along
 * with the footage, and the original shape of anything the cut only clipped.
 * That is the span's archive. Putting it back opens the timeline at `at`,
 * pushes everything after it along, and lays the archive back in.
 */

const EPS = 0.001;
const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 9)}`;

type Timed = { id: string; start: number; duration: number };
type Layer = "clips" | "effects" | "subtitles" | "chapters";
const LAYERS: Layer[] = ["clips", "effects", "subtitles", "chapters"];

/** a span's position in the recording itself: every earlier hole adds to it */
export function sourceStartOf(removed: RemovedSpan[], index: number): number {
  let out = removed[index].at;
  for (let i = 0; i < index; i += 1) out += removed[i].len;
  return out;
}

/**
 * Cuts [s, e) out of a timed layer. Items wholly inside go to `archived`;
 * items the cut only clipped are shortened and their original shape (relative
 * to s) goes to `clipped`, so putting the span back can restore them exactly.
 */
function cutLayer<T extends Timed>(list: T[], s: number, e: number, archived: T[], clipped: RemovedSpan["clipped"], layer: Layer): T[] {
  const len = e - s;
  const out: T[] = [];
  for (const it of list) {
    const a = it.start;
    const b = it.start + it.duration;
    if (b <= s + EPS) {
      out.push(it);
    } else if (a >= e - EPS) {
      it.start = a - len;
      out.push(it);
    } else if (a >= s - EPS && b <= e + EPS) {
      archived.push({ ...it, start: a - s });
    } else {
      const keep = Math.max(0, s - a) + Math.max(0, b - e);
      if (keep < 0.08) {
        archived.push({ ...it, start: a - s });
        continue;
      }
      // Remembered even when the item ran right across the cut: a later cut
      // can take its head, after which it starts exactly where this hole sits
      // and would otherwise look like something that comes after it.
      clipped!.push({ layer, id: it.id, start: a - s, duration: b - a, across: a < s && b > e });
      it.start = Math.min(a, s);
      it.duration = keep;
      out.push(it);
    }
  }
  return out;
}

export interface RemoveMeta {
  reason: NonNullable<RemovedSpan["reason"]>;
  label?: string;
}

/**
 * Takes [s, e) out of the timeline and archives what was in it. Every layer
 * shifts back over the hole, and the hole is recorded in `removed` — that list
 * is what playback and the exporter read to skip the footage.
 */
export function removeSpan(d: Project, s: number, e: number, meta: RemoveMeta): void {
  const len = e - s;
  if (len <= 0.01) return;

  const span: RemovedSpan = {
    id: uid("cut"),
    at: s,
    len,
    reason: meta.reason,
    label: meta.label,
    removedAt: Date.now(),
    content: { clips: [], effects: [], subtitles: [], chapters: [], touchpoints: [], script: [], nested: [] },
    clipped: [],
  };
  const c = span.content!;

  d.clips = cutLayer(d.clips, s, e, c.clips, span.clipped, "clips");
  d.effects = cutLayer(d.effects, s, e, c.effects, span.clipped, "effects");
  d.subtitles = cutLayer(d.subtitles, s, e, c.subtitles, span.clipped, "subtitles");
  const chapters = cutLayer(d.chapters, s, e, c.chapters, span.clipped, "chapters");
  if (chapters.length) {
    d.chapters = chapters;
  } else {
    // every step was inside the cut; one has to stay, stretched over what is left
    const keepCh = c.chapters.shift()!;
    d.chapters = [{ ...keepCh, start: 0, duration: Math.max(0.5, d.durationSec - len) }];
  }

  const tps: Touchpoint[] = [];
  for (const tp of d.touchpoints) {
    if (tp.t < s) tps.push(tp);
    else if (tp.t >= e) tps.push({ ...tp, t: tp.t - len });
    else c.touchpoints.push({ ...tp, t: tp.t - s });
  }
  d.touchpoints = tps;

  const script: ScriptSegment[] = [];
  for (const sg of d.script) {
    if (sg.start < s) script.push(sg);
    else if (sg.start >= e) script.push({ ...sg, start: sg.start - len });
    else c.script.push({ ...sg, start: sg.start - s });
  }
  d.script = script;

  // Holes already inside this cut become part of it: putting this span back
  // brings them back as holes in the same places, still restorable on their own.
  const before: RemovedSpan[] = [];
  const after: RemovedSpan[] = [];
  for (const r of d.removed ?? []) {
    if (r.at <= s + EPS) before.push(r);
    else if (r.at >= e - EPS) after.push({ ...r, at: Math.max(s, r.at - len) });
    else c.nested.push({ ...r, at: r.at - s });
  }
  // the recording this hole skips includes the holes it swallowed
  span.len = len + c.nested.reduce((a, r) => a + r.len, 0);
  d.removed = [...before, span, ...after];
  d.durationSec = Math.max(0.5, d.durationSec - len);
  // a demo's recorded spans no longer describe the edit; export reads `removed`
  d.cut = undefined;
}

/** Puts a removed span back where it was cut from. Returns false if it is gone. */
export function restoreSpan(d: Project, spanId: string): boolean {
  const list = d.removed ?? [];
  const i = list.findIndex((r) => r.id === spanId);
  if (i < 0) return false;
  const span = list[i];
  const x = span.at;
  const c = span.content;
  // `len` is recording skipped; holes it swallowed stay holes, so the timeline
  // only opens by the rest
  const L = span.len - (c?.nested ?? []).reduce((a, r) => a + r.len, 0);

  // open the timeline at x: things after it move along, things across it stretch
  // whether the steps and the picture ran to the very end before this put-back
  const reachesEnd = (items: Timed[]) => items.some((it) => it.start + it.duration >= d.durationSec - EPS);
  const fromStart = (items: Timed[]) => items.some((it) => it.start <= EPS);
  const chaptersToEnd = reachesEnd(d.chapters);
  const videoToEnd = reachesEnd(d.clips.filter((cl) => cl.track === "video"));
  const chaptersFromStart = fromStart(d.chapters);
  const videoFromStart = fromStart(d.clips.filter((cl) => cl.track === "video"));

  // items with a record of what this cut took from them are handled below,
  // exactly, instead of by the general rule
  const recorded = new Set((span.clipped ?? []).map((k) => `${k.layer}:${k.id}`));
  for (const layer of LAYERS) {
    for (const it of d[layer] as Timed[]) {
      if (recorded.has(`${layer}:${it.id}`)) continue;
      if (it.start >= x - EPS) it.start += L;
      else if (it.start + it.duration > x + EPS) it.duration += L;
    }
  }
  for (const tp of d.touchpoints) if (tp.t >= x - EPS) tp.t += L;
  for (const sg of d.script) if (sg.start >= x - EPS) sg.start += L;

  // Items this cut only clipped get back the piece it took, and nothing more:
  // restoring their whole original shape would also undo any later cut that
  // trimmed them (put back a head trim, and the tail trim would vanish too).
  for (const k of span.clipped ?? []) {
    const it = (d[k.layer] as Timed[]).find((o) => o.id === k.id);
    if (!it) continue;
    if (k.across) {
      // the cut was inside it: it opens back up by the whole span
      it.duration += L;
    } else if (k.start >= 0) {
      // it began inside the cut, so the cut left it starting at x; its head comes back
      it.start = x + k.start;
      it.duration += L - k.start;
    } else {
      // it ended inside the cut; its tail comes back. It may already run past x
      // (a later cut's footage, put back first) — that part is not this span's.
      it.duration += Math.min(L, k.start + k.duration);
    }
  }

  if (c) {
    const taken = new Set<string>();
    for (const layer of LAYERS) for (const it of d[layer] as Timed[]) taken.add(it.id);
    const lay = <T extends { id: string }>(items: T[], prefix: string, place: (it: T) => T): T[] =>
      items.map((it) => {
        const id = taken.has(it.id) ? uid(prefix) : it.id;
        taken.add(id);
        return place({ ...it, id });
      });
    d.clips.push(...lay<Clip>(c.clips, "clip", (it) => ({ ...it, start: x + it.start })));
    d.effects.push(...lay<Effect>(c.effects, "fx", (it) => ({ ...it, start: x + it.start })));
    d.subtitles.push(...lay<SubtitleCue>(c.subtitles, "sub", (it) => ({ ...it, start: x + it.start })));
    d.chapters.push(...lay<Chapter>(c.chapters, "ch", (it) => ({ ...it, start: x + it.start })));
    d.touchpoints.push(...lay<Touchpoint>(c.touchpoints, "tp", (it) => ({ ...it, t: x + it.t })));
    d.script.push(...lay<ScriptSegment>(c.script, "seg", (it) => ({ ...it, start: x + it.start })));
  }

  // footage nobody archived a clip for (a summary's skipped stretch) still
  // needs a picture, its sound and a step to sit in
  const mid = x + L / 2;
  const covers = (it: Timed) => it.start <= mid && it.start + it.duration >= mid;
  const label = spanTitle(span);
  if (!d.clips.some((cl) => cl.track === "video" && covers(cl))) {
    const near = d.clips.find((cl) => cl.track === "video");
    d.clips.push({ id: uid("clip"), track: "video", start: x, duration: L, label, frame: near?.frame ?? 0, color: near?.color ?? "#5B5FD1", speed: 1, volume: near?.volume ?? 1 });
  }
  const ownAudio = d.clips.find((cl) => cl.track === "audio" && !cl.meta?.vo);
  if (ownAudio && !d.clips.some((cl) => cl.track === "audio" && !cl.meta?.vo && covers(cl))) {
    d.clips.push({ id: uid("clip"), track: "audio", start: x, duration: L, label: ownAudio.label, frame: 0, color: ownAudio.color, volume: ownAudio.volume ?? 1 });
  }
  // Only a summary's gap (or a hole saved before archives existed) has no record
  // of the steps it sat in. Anything else brings its steps back from the
  // archive, and footage that was never in a step stays out of one.
  if ((span.reason === "summary" || !c) && !d.chapters.some(covers)) {
    d.chapters.push({ id: uid("ch"), name: label, start: x, duration: L, frame: 0, summary: "" });
  }

  const byStart = (a: Timed, b: Timed) => a.start - b.start;
  // Steps and the video track tile the timeline. Putting cuts back out of the
  // order they were made can leave a sliver over or under where one item was
  // clipped by one cut and archived whole by another; close those up so the
  // step list and the picture never show a gap or a double.
  const end = d.durationSec + L;
  d.chapters = tile(d.chapters.sort(byStart), chaptersFromStart, chaptersToEnd ? end : undefined);
  const videos = tile(d.clips.filter((cl) => cl.track === "video").sort(byStart), videoFromStart, videoToEnd ? end : undefined);
  d.clips = [...videos, ...d.clips.filter((cl) => cl.track !== "video")];
  d.clips.sort(byStart);
  d.effects.sort(byStart);
  d.subtitles.sort(byStart);
  d.chapters.sort(byStart);
  d.touchpoints.sort((a, b) => a.t - b.t);
  d.script.sort((a, b) => a.start - b.start);

  // holes after this one move along; holes it was holding come back in place
  const nested = (c?.nested ?? []).map((r) => ({ ...r, at: x + r.at }));
  d.removed = [...list.slice(0, i), ...nested, ...list.slice(i + 1).map((r) => ({ ...r, at: r.at + L }))];
  d.durationSec += L;
  d.cut = undefined;
  return true;
}

/**
 * Closes slivers between neighbours in a sorted run: each item runs up to the
 * next one. Its start and end are left alone unless they reached the start
 * or end of the video before — a project whose steps never covered its last
 * second keeps it that way.
 */
function tile<T extends Timed>(items: T[], fromZero: boolean, end?: number): T[] {
  // a run that began at the very start still does
  if (fromZero && items.length && items[0].start > 0) {
    items[0].duration += items[0].start;
    items[0].start = 0;
  }
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1];
    // an item squeezed to nothing between its neighbours keeps a sliver rather than vanishing
    if (items[i].start < prev.start + 0.1) {
      const shift = prev.start + 0.1 - items[i].start;
      items[i].start += shift;
      items[i].duration = Math.max(0.1, items[i].duration - shift);
    }
    // steps and video clips sit back to back in Screvo, so any gap or overlap
    // between neighbours is one a put-back left behind
    prev.duration = items[i].start - prev.start;
  }
  // a run that reached the end before still does
  const last = items[items.length - 1];
  if (last && end !== undefined) last.duration = Math.max(0.1, end - last.start);
  return items;
}

/** Older projects recorded holes without ids or archives; give them ids so they can be put back. */
export function ensureSpanIds(p: Project): Project {
  if (!p.removed?.some((r) => !r.id)) return p;
  return { ...p, removed: p.removed.map((r) => (r.id ? r : { ...r, id: uid("cut") })) };
}

export function spanTitle(span: RemovedSpan): string {
  if (span.label) return span.label;
  switch (span.reason) {
    case "summary": return "Left out of the summary";
    case "step": return "Deleted step";
    case "clip": return "Deleted clip";
    case "trim": return "Trimmed footage";
    default: return "Removed footage";
  }
}
