/**
 * The video models Screvo offers, out of the several hundred that Open
 * Generative AI (github.com/Anil-matcha/Open-Generative-AI, MIT) reaches through
 * the same API. The ids and parameter names follow that project's model list.
 *
 * Intros and outros always use Motion Graphics: it writes animation code and
 * renders it, so titles come out spelled right. The other models paint pixels
 * and cannot be trusted with words, so they are only offered for scenes.
 *
 * Screvo pays for every clip, so the list is short and lengths stop at 10s. The
 * server (api/clips.ts) holds the same list and refuses anything outside it.
 */

export type GenKind = "intro" | "outro" | "video";

export interface GenModel {
  id: string;
  name: string;
  blurb: string;
  min: number;
  max: number;
}

export const TITLE_MODEL: GenModel = {
  id: "motion-graphics",
  name: "Motion Graphics",
  blurb: "Animated text, shapes and charts. Words stay readable.",
  min: 5,
  max: 10,
};

export const SCENE_MODELS: GenModel[] = [
  {
    id: "pixverse-v6-t2v",
    name: "PixVerse V6",
    blurb: "Clean 720p footage, silent.",
    min: 3,
    max: 10,
  },
  {
    id: "kling-4.0-flash-text-to-video",
    name: "Kling 4.0 Flash",
    blurb: "720p footage with sound.",
    min: 3,
    max: 10,
  },
  TITLE_MODEL,
];

export const modelById = (id: string): GenModel => SCENE_MODELS.find((m) => m.id === id) ?? TITLE_MODEL;

export const clampLength = (m: GenModel, sec: number) => Math.round(Math.max(m.min, Math.min(m.max, sec)));

export const TITLE_STYLES: Record<string, string> = {
  Clean: "minimal and modern, generous spacing, smooth easing",
  Bold: "oversized kinetic typography, fast confident cuts",
  Glow: "soft glowing gradients and light particles",
  Playful: "bouncy shapes and springy motion",
};

/** Turns the intro/outro form into a prompt. The words to show are quoted exactly. */
export function titlePrompt(o: {
  kind: "intro" | "outro";
  title: string;
  line: string;
  style: string;
  accent: string;
  notes: string;
}): string {
  // a quote inside the title would end the quoted text early
  const quoted = (s: string) => `"${s.trim().replace(/["“”]/g, "'")}"`;
  return [
    o.kind === "intro"
      ? "An opening title animation for a product demo video."
      : "A closing end-card animation for a product demo video.",
    `Main text, exactly as written: ${quoted(o.title)}.`,
    o.line.trim() ? `Smaller second line, exactly as written: ${quoted(o.line)}.` : "",
    "Show no other words, logos or names.",
    `Style: ${TITLE_STYLES[o.style] ?? TITLE_STYLES.Clean}. Accent colour ${o.accent}.`,
    // phone recordings are taller than 9:16, so the clip sits between two bars;
    // black edges are what make those bars disappear
    "Black background that stays pure black along the top and bottom edges.",
    "Keep all text well inside the frame.",
    o.kind === "intro"
      ? "The text animates in quickly, holds, then clears to black at the end."
      : "The text animates in quickly and holds still until the end.",
    o.notes.trim(),
  ]
    .filter(Boolean)
    .join(" ");
}
