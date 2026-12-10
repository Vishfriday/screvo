// ---------------------------------------------------------------------------
// Screvo domain model
// ---------------------------------------------------------------------------

export type ProjectStatus = "draft" | "processing" | "ready" | "published" | "shared";

export interface Touchpoint {
  id: string;
  /** normalized 0..1 within the 9:16 frame */
  x: number;
  y: number;
  /** seconds from project start */
  t: number;
  label?: string;
  /** was this touch promoted into a key moment by the AI */
  key?: boolean;
}

/** A stretch of recording taken out of the timeline, archived so it can be put back. */
export interface RemovedSpan {
  /** older projects stored holes without one; the store fills it in on load */
  id?: string;
  /** timeline seconds where the hole sits */
  at: number;
  /** seconds of recording it skips */
  len: number;
  /** what took it out */
  reason?: "summary" | "step" | "clip" | "trim";
  /** a name for the archive list, e.g. the deleted step's name */
  label?: string;
  removedAt?: number;
  /** what lived inside the span, with times relative to its start */
  content?: {
    clips: Clip[];
    effects: Effect[];
    subtitles: SubtitleCue[];
    chapters: Chapter[];
    touchpoints: Touchpoint[];
    script: ScriptSegment[];
    /** holes that were already inside this one when it was cut */
    nested: RemovedSpan[];
  };
  /** the original shape of items the cut only shortened, relative to `at` */
  clipped?: {
    layer: "clips" | "effects" | "subtitles" | "chapters";
    id: string;
    start: number;
    duration: number;
    /** the cut fell entirely inside this item */
    across?: boolean;
  }[];
}

export type TrackKind = "video" | "audio" | "subtitles" | "effects" | "animations";

export interface Clip {
  id: string;
  track: TrackKind;
  start: number; // seconds on the timeline
  duration: number; // seconds
  label: string;
  /** source frame index for thumbnails (into the demo frame set) */
  frame?: number;
  speed?: number; // 1 = normal
  volume?: number; // 0..1
  color?: string;
  /** effect payload for effects/animations/subtitle tracks */
  meta?: Record<string, any>;
}

export interface Chapter {
  id: string;
  name: string;
  start: number;
  duration: number;
  frame: number;
  summary?: string;
}

export type EffectType =
  | "touchpoint"
  | "zoom"
  | "parallax"
  | "transition"
  | "tint"
  | "cta"
  | "text"
  | "effect"
  | "animation";

export interface Effect {
  id: string;
  type: EffectType;
  start: number;
  duration: number;
  /** normalized focal point when relevant */
  x?: number;
  y?: number;
  params: Record<string, any>;
  label: string;
}

export interface SubtitleCue {
  id: string;
  start: number;
  duration: number;
  text: string;
  orientation: "horizontal" | "vertical";
  position: string; // e.g. "bottom", "center-left"
  animation: string; // e.g. "typewriter"
  highlight: {
    enabled: boolean;
    auto: boolean;
    color: string;
    style: string; // rounded | marker | pill | underline | glow | soft
    opacity: number;
    radius: number;
    padding: number;
  };
}

/** An opening card drawn over the first seconds of the video. */
export interface Intro {
  /** which template draws it — see `src/data/intros.ts` */
  template: string;
  title: string;
  subtitle: string;
  /** how long the card stays up, in seconds */
  duration: number;
  accent: string;
}

/** Noise cancellation for the recording's own sound. */
export interface Denoise {
  enabled: boolean;
  /** 0 = barely touch it, 1 = as hard as it goes before artefacts creep in */
  strength: number;
  /** takes out desk rumble below the range a voice uses */
  highPass: boolean;
  /** pushes the gaps between phrases further down */
  gate: boolean;
}

/** What the recording's own audio does in the finished video. */
export interface AudioSettings {
  /** 0..1; 0 drops the room entirely and leaves only narration and music */
  sourceVolume: number;
  denoise: Denoise;
}

/** The music bed that plays under the narration. */
export interface MusicBed {
  uri: string;
  name: string;
  /** where the track came from; "stock" only appears in projects made before
   *  Screvo dropped its generated beds, and still plays from its saved file */
  source: "device" | "stock";
  /** 0..1, well under the narration by default */
  volume: number;
  fadeIn: boolean;
  fadeOut: boolean;
  /** repeats the bed until the video ends */
  loop: boolean;
}

export interface ScriptSegment {
  id: string;
  chapterId: string;
  text: string;
  start: number;
  /** generated voice-over clip for this step, when one has been made */
  audioUri?: string;
  /** that clip's measured length in seconds */
  audioDur?: number;
}

export interface Project {
  id: string;
  name: string;
  status: ProjectStatus;
  /** how the source footage got in — screen recording, an uploaded video, or a Drive import */
  source?: "screen" | "video" | "drive";
  /** what this project is: a step-by-step walkthrough, or a short product demo cut */
  videoType?: "walkthrough" | "demo";
  /** whether the footage went through AI analysis or straight to the editor */
  analysed?: boolean;
  /** local file URI (native) or object URL (web) of the real footage, when there is one.
   *  When set, the editor plays this video instead of the synthetic demo frames. */
  sourceUri?: string;
  durationSec: number;
  /** spans taken out of the timeline (a summary, a deleted step or clip, a
   *  trim), so playback skips them in the source footage. In source order, so
   *  `at` is ascending. Each keeps what was cut with it so it can be put back. */
  removed?: RemovedSpan[];
  /** the spans of the SOURCE this edit keeps, in order — what an export writes */
  cut?: { start: number; end: number }[];
  /** how fast the finished video plays. The timeline stays in 1x seconds; this
   *  only changes how quickly it is played back and written out. */
  speed?: number;
  /** the picture size of the source file, once something has measured it */
  frameSize?: { width: number; height: number };
  createdAt: number;
  updatedAt: number;
  aspect: "9:16" | "1:1" | "16:9";
  /** true while the shape is still being taken from the footage, so measuring
   *  a landscape source can turn the project landscape. A deliberate choice in
   *  the Crop panel clears this and the shape stops moving on its own. */
  aspectAuto?: boolean;
  summary: string;
  /** set when the AI analysis failed and a sample result stands in for it,
   *  so the result screen can say so instead of presenting the sample as real */
  analysisError?: string;
  thumbnailFrame: number;
  chapters: Chapter[];
  clips: Clip[];
  effects: Effect[];
  subtitles: SubtitleCue[];
  touchpoints: Touchpoint[];
  script: ScriptSegment[];
  tint: {
    preset: string;
    color: string;
    intensity: number;
    brightness: number;
    contrast: number;
    saturation: number;
    opacity: number;
  };
  voice: {
    voice: string;
    language: string;
    speed: number;
    tone: string;
    /** voice-over playback level in the preview, 0..1 */
    volume?: number;
    /** silences the voice-over without discarding the clips */
    muted?: boolean;
  };
  /** the opening card, when one has been added */
  intro?: Intro;
  /** the music bed, when one has been added */
  music?: MusicBed;
  /** what the recording's own sound does, and how much of it is cleaned away */
  audio?: AudioSettings;
  shared?: boolean;
}

/** A clip being made, or already made, by a video generation model. */
export interface GenJob {
  /** also what the server knows it by, so it can be collected after a restart */
  id: string;
  kind: "intro" | "outro" | "video";
  title: string;
  model: string;
  aspect: "9:16" | "1:1" | "16:9";
  durationSec: number;
  status: "running" | "ready" | "failed";
  error?: string;
  /** a failure worth asking about again: the clip itself may be fine */
  canRecheck?: boolean;
  /** the saved clip */
  uri?: string;
  createdAt: number;
}

export interface EditOp {
  id: string;
  label: string;
  /** inverse patch applied on undo */
  undo: () => void;
  redo: () => void;
  at: number;
}

export interface AIRecommendation {
  id: string;
  title: string;
  detail: string;
  tool: EffectType | "chapter" | "subtitle" | "script";
  apply: () => void;
}

export interface ToastMsg {
  id: string;
  text: string;
  tone?: "default" | "success" | "error" | "ai";
}
