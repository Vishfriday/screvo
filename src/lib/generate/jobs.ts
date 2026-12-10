import { Platform } from "react-native";
import { File, Paths } from "expo-file-system";
import { useStore } from "@/store/useStore";
import type { GenJob } from "@/lib/types";
import type { AspectId } from "@/lib/aspect";
import { canJoinClips, joinClips, mediaInfo } from "../../../modules/screvo-screen-capture";
import { checkClip, GenError, requestClip } from "./client";
import { clampLength, modelById } from "./models";
import { addToEnd, addToStart, sourceEnd } from "./splice";

/**
 * Running generation jobs.
 *
 * A clip takes minutes and costs money, so a job lives in the saved store, not
 * in a screen. Its id is enough to collect the clip from the server later, even
 * after the app was closed.
 */

const POLL_MS = 5000;
const GIVE_UP_MS = 30 * 60 * 1000;
const watching = new Set<string>();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const jobOf = (id: string) => useStore.getState().genJobs.find((j) => j.id === id);
const rand = () => Math.random().toString(36).slice(2, 12).padEnd(10, "0");

/** Starts a clip. Resolves once the server has answered, whatever it said. */
export async function startJob(o: {
  kind: GenJob["kind"];
  title: string;
  prompt: string;
  model: string;
  aspect: AspectId;
  durationSec: number;
}): Promise<void> {
  const { addGenJob, patchGenJob, toast, betaEmail } = useStore.getState();
  const model = modelById(o.model);
  const seconds = clampLength(model, o.durationSec);
  const id = `gen_${Date.now().toString(36)}_${rand()}${rand()}`;
  // saved before it is sent, so a clip the server did start is never orphaned
  addGenJob({ id, kind: o.kind, title: o.title, model: model.id, aspect: o.aspect, durationSec: seconds, status: "running", createdAt: Date.now() });
  try {
    await requestClip({ id, email: betaEmail, model: model.id, prompt: o.prompt, aspect: o.aspect, seconds });
  } catch (e: any) {
    // no answer is not a no: watching finds out whether the server got it
    if (!(e instanceof GenError) || !e.retryable) {
      const message = e?.message ?? "The clip could not be started";
      patchGenJob(id, { status: "failed", error: message });
      toast(message, "error");
      return;
    }
  }
  void watchJob(id);
}

async function saveClip(job: GenJob, url: string): Promise<string> {
  // the web build has no file system to keep it in
  if (Platform.OS === "web") return url;
  const file = await File.downloadFileAsync(url, new File(Paths.document, `${job.id}.mp4`), { idempotent: true });
  if (!file.exists || !file.size) throw new Error("empty download");
  return file.uri;
}

/** Follows a clip to its end. Safe to call twice for the same one. */
export async function watchJob(id: string): Promise<void> {
  if (watching.has(id)) return;
  watching.add(id);
  const { patchGenJob, toast } = useStore.getState();
  const since = Date.now();
  try {
    // a clip removed from the list stops being followed
    for (let job = jobOf(id); job; job = jobOf(id)) {
      let trouble = "This is taking unusually long. Check again later.";
      try {
        const url = await checkClip(id);
        if (url) {
          const uri = await saveClip(job, url).catch(() => {
            throw new GenError("The clip is finished but could not be downloaded.", true);
          });
          if (!jobOf(id)) {
            if (Platform.OS !== "web") new File(uri).delete();
            return;
          }
          patchGenJob(id, { status: "ready", uri, error: undefined });
          toast(`“${job.title}” is ready`, "ai");
          return;
        }
      } catch (e: any) {
        // a request whose connection dropped can still be on its way to the server
        const tooSoon = e instanceof GenError && e.status === 404 && Date.now() - job.createdAt < 90_000;
        if (!tooSoon && (!(e instanceof GenError) || !e.retryable)) throw e;
        trouble = e.message;
      }
      if (Date.now() - since > GIVE_UP_MS) throw new GenError(trouble, true);
      await wait(POLL_MS);
    }
  } catch (e: any) {
    const message = e?.message ?? "The clip could not be made";
    patchGenJob(id, { status: "failed", error: message, canRecheck: e instanceof GenError && e.retryable });
    toast(message, "error");
  } finally {
    watching.delete(id);
  }
}

/** Asks again for a clip that was started but never collected. */
export function recheckJob(id: string) {
  useStore.getState().patchGenJob(id, { status: "running", error: undefined });
  void watchJob(id);
}

/** Picks up whatever was in flight when the app last closed. */
export function resumeJobs() {
  for (const job of useStore.getState().genJobs) if (job.status === "running") void watchJob(job.id);
}

/** Forgets a clip, and deletes its file unless a project is built on it. */
export function deleteJob(id: string) {
  const job = jobOf(id);
  const { dropGenJob, projects, past, future } = useStore.getState();
  dropGenJob(id);
  if (!job?.uri || Platform.OS === "web") return;
  if ([...projects, ...past, ...future].some((p) => p.sourceUri === job.uri)) return;
  try {
    new File(job.uri).delete();
  } catch {
    // already gone
  }
}

/** Makes a project whose footage is the clip itself, and returns its id. */
export function projectFromClip(job: GenJob): string | null {
  const { createProject, canCreateVideo } = useStore.getState();
  if (!job.uri || !canCreateVideo()) return null;
  const dur = job.durationSec;
  return createProject({
    name: job.title,
    status: "ready",
    analysed: false,
    source: "video",
    sourceUri: job.uri,
    durationSec: dur,
    clips: [{ id: `clip_${Date.now()}`, track: "video", start: 0, duration: dur, label: "Generated video", frame: 0, color: "#5B5FD1", speed: 1, volume: 1 }],
    chapters: [{ id: `ch_${Date.now()}`, name: job.title, start: 0, duration: dur, frame: 0, summary: "" }],
  });
}

/** Joins a clip onto the open project's footage and moves the project onto the result. */
export async function addClipToProject(job: GenJob, where: "start" | "end"): Promise<void> {
  const project = useStore.getState().editing();
  if (!project?.sourceUri) throw new Error("This project has no recording to add a clip to");
  if (!job.uri) throw new Error("This clip has not been saved yet");
  if (!canJoinClips()) throw new Error("Adding clips needs the latest Screvo app on Android.");

  const from = project.sourceUri;
  const [main, clip] = await Promise.all([mediaInfo(from), mediaInfo(job.uri)]);
  const stop = sourceEnd(project);
  // the project's idea of its length can be a fraction short of the file's;
  // drop that sliver instead of showing it as removed footage
  const trimTo = where === "end" && main.durationSec - stop > 0 && main.durationSec - stop <= 0.6 ? stop : undefined;
  const joined = await joinClips(from, job.uri, where, trimTo);

  const { editorId, editing, commit, seek, pause } = useStore.getState();
  const now = editing();
  // joining takes a while; what it was made for has to still be there
  const moved = editorId !== project.id || now?.sourceUri !== from || (where === "end" && Math.abs(sourceEnd(now) - stop) > 0.01);
  if (moved) {
    try {
      new File(joined.uri).delete();
    } catch {
      // nothing to tidy
    }
    throw new Error("The project changed while the clip was being added. Try again.");
  }

  const label = job.kind === "intro" ? "Intro" : job.kind === "outro" ? "Outro" : job.title;
  pause();
  const at = now!.durationSec;
  commit(`Add ${label} ${job.id}`, (d) => {
    if (where === "start") addToStart(d, joined.uri, clip.durationSec, label);
    else addToEnd(d, joined.uri, trimTo ?? main.durationSec, joined.durationSec, label);
  });
  seek(where === "start" ? 0 : at + 0.05);
}
