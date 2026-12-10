import type { Project } from "@/lib/types";

/**
 * Adding a generated clip to either end of a project.
 *
 * The clip is joined onto the recording as one new file (see the native
 * `joinClips`), and these move the project onto that file. From then on the
 * clip is ordinary footage with its own step, so trimming, deleting, putting
 * back, undo and export need to know nothing about it.
 */

const uid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 9)}`;

/** Where the edit stops in its source file: its own length plus every hole in it. */
export const sourceEnd = (p: Pick<Project, "durationSec" | "removed">) =>
  p.durationSec + (p.removed ?? []).reduce((a, r) => a + r.len, 0);

function lay(d: Project, start: number, duration: number, label: string) {
  const own = d.clips.find((c) => c.track === "audio" && !c.meta?.vo);
  const added = [
    { id: uid("clip"), track: "video" as const, start, duration, label, frame: 0, color: "#EDBF1B", speed: 1, volume: 1, meta: { generated: true } },
    ...(own ? [{ id: uid("clip"), track: "audio" as const, start, duration, label, frame: 0, color: own.color, volume: 1 }] : []),
  ];
  const chapter = { id: uid("ch"), name: label, start, duration, frame: 0, summary: "" };
  if (start === 0) {
    d.clips.unshift(...added);
    d.chapters.unshift(chapter);
  } else {
    d.clips.push(...added);
    d.chapters.push(chapter);
  }
}

/** `joinedUri` holds the clip for `len` seconds, then the old source. */
export function addToStart(d: Project, joinedUri: string, len: number, label: string) {
  for (const layer of [d.clips, d.effects, d.subtitles, d.chapters, d.script]) for (const it of layer) it.start += len;
  for (const tp of d.touchpoints) tp.t += len;
  d.removed = d.removed?.map((r) => ({ ...r, at: r.at + len }));
  lay(d, 0, len, label);
  d.durationSec += len;
  d.sourceUri = joinedUri;
  // a demo's recorded spans describe the old file; export reads `removed`
  d.cut = undefined;
  // the title card draws over the opening seconds, which are now a title already
  d.intro = undefined;
}

/**
 * `joinedUri` holds the old source for `clipAt` seconds, then the clip until
 * `joinedEnd`. Footage between where the edit stops and `clipAt` was never in
 * the edit, so it is recorded as a hole that playback jumps over.
 */
export function addToEnd(d: Project, joinedUri: string, clipAt: number, joinedEnd: number, label: string) {
  const at = d.durationSec;
  const unused = clipAt - sourceEnd(d);
  if (unused > 0.05) {
    d.removed = [
      ...(d.removed ?? []),
      { id: uid("cut"), at, len: unused, reason: "trim", label: "End of the recording", removedAt: Date.now() },
    ];
  }
  // measured from where playback will actually enter the clip
  const len = Math.max(0.1, joinedEnd - sourceEnd(d));
  lay(d, at, len, label);
  d.durationSec = at + len;
  d.sourceUri = joinedUri;
  d.cut = undefined;
}
