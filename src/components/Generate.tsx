import React, { useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useRouter } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import { Check, Film, Mail, Play, RotateCcw, Trash2, TriangleAlert } from "lucide-react-native";
import { Button } from "@/components/ui/Button";
import { ChipGroup, ColorRow, Segmented, Slider } from "@/components/ui/Controls";
import { PanelSection } from "@/components/editor/panels/common";
import { ConfirmDialog } from "@/components/ui/Misc";
import { useStore } from "@/store/useStore";
import { aspectRatioOf, type AspectId } from "@/lib/aspect";
import { clipAllowance, SERVER, type Allowance } from "@/lib/generate/client";
import { addClipToProject, deleteJob, projectFromClip, recheckJob, startJob } from "@/lib/generate/jobs";
import { clampLength, modelById, SCENE_MODELS, TITLE_MODEL, TITLE_STYLES, titlePrompt, type GenKind } from "@/lib/generate/models";
import type { GenJob } from "@/lib/types";
import { joinProgress } from "../../modules/screvo-screen-capture";
import { colors } from "@/theme/tokens";

/** Asks for the beta sign-up email, which is what clips are counted against. */
function BetaEmail() {
  const setBetaEmail = useStore((s) => s.setBetaEmail);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const go = async () => {
    setBusy(true);
    setError("");
    try {
      const clean = email.trim().toLowerCase();
      await clipAllowance(clean);
      setBetaEmail(clean);
    } catch (e: any) {
      setError(e?.message ?? "That did not work. Try again.");
      setBusy(false);
    }
  };

  return (
    <View style={styles.setup}>
      <Mail size={22} color={colors.brand200} />
      <Text style={styles.setupTitle}>AI clips are part of the beta</Text>
      <Text style={styles.setupBody}>Enter the email you joined the beta with. Clips are free while the beta lasts.</Text>
      <TextInput
        value={email}
        onChangeText={setEmail}
        placeholder="you@example.com"
        placeholderTextColor={colors.ink500}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        returnKeyType="go"
        onSubmitEditing={() => { if (!busy && email.includes("@")) go(); }}
        style={[styles.input, { alignSelf: "stretch", marginTop: 14 }]}
      />
      {error ? <Text style={styles.setupError}>{error}</Text> : null}
      <Button label={busy ? "Checking…" : "Continue"} full disabled={busy || !email.includes("@")} onPress={go} style={{ marginTop: 10 }} />
      <Pressable onPress={() => Linking.openURL(`${SERVER}/beta`)} hitSlop={8} style={{ marginTop: 12 }}>
        <Text style={styles.link}>Not in the beta yet? Join here</Text>
      </Pressable>
    </View>
  );
}

/** The form that describes a clip and starts making it. */
export function GenerateForm({ kinds, aspect: fixedAspect, name = "" }: { kinds: GenKind[]; aspect?: AspectId; name?: string }) {
  const betaEmail = useStore((s) => s.betaEmail);
  const setBetaEmail = useStore((s) => s.setBetaEmail);
  // a clip finishing or failing can change how many are left
  const jobStates = useStore((s) => s.genJobs.map((j) => j.status).join());
  const canCreateVideo = useStore((s) => s.canCreateVideo);
  const [kind, setKind] = useState<GenKind>(kinds[0]);
  // the video's name makes a good title but a poor sign-off, so each keeps its own words
  const [words, setWords] = useState({ intro: name, outro: "" });
  const [lines, setLines] = useState({ intro: "", outro: "" });
  const [notes, setNotes] = useState("");
  const [style, setStyle] = useState("Clean");
  const [accent, setAccent] = useState<string>(colors.brand);
  const [scene, setScene] = useState("");
  const [sceneModel, setSceneModel] = useState(SCENE_MODELS[0].id);
  const [length, setLength] = useState(5);
  const [pickedAspect, setPickedAspect] = useState<AspectId>("9:16");
  const [allowance, setAllowance] = useState<Allowance | null>(null);
  const [sending, setSending] = useState(false);

  const isScene = kind === "video";
  const card = kind === "outro" ? "outro" : "intro";
  const title = words[card];
  const line = lines[card];
  const model = isScene ? modelById(sceneModel) : TITLE_MODEL;
  const aspect = fixedAspect ?? pickedAspect;
  const sec = clampLength(model, length);
  const ready = isScene ? scene.trim().length > 3 : title.trim().length > 0;

  useEffect(() => {
    if (!betaEmail || sending) return;
    let live = true;
    clipAllowance(betaEmail)
      .then((a) => live && setAllowance(a))
      // the server checks again when a clip is asked for, so not knowing is fine
      .catch(() => live && setAllowance(null));
    return () => {
      live = false;
    };
  }, [betaEmail, sending, jobStates]);

  if (!betaEmail) return <BetaEmail />;

  const go = async () => {
    // a standalone video needs a free beta slot to be opened, so check before paying
    if (isScene && !fixedAspect && !canCreateVideo()) return;
    setSending(true);
    await startJob({
      kind,
      title: isScene ? scene.trim().slice(0, 48) : title.trim(),
      prompt: isScene ? scene.trim() : titlePrompt({ kind, title, line, style, accent, notes }),
      model: model.id,
      aspect,
      durationSec: sec,
    });
    setSending(false);
  };

  return (
    <View>
      {kinds.length > 1 && (
        <Segmented<GenKind>
          value={kind}
          onChange={setKind}
          options={kinds.map((k) => ({ value: k, label: k === "intro" ? "Intro" : k === "outro" ? "Outro" : "Scene" }))}
        />
      )}

      {isScene ? (
        <>
          <PanelSection title="What should it show?">
            <TextInput
              value={scene}
              onChangeText={setScene}
              placeholder="A phone on a wooden desk at sunrise, slow push in"
              placeholderTextColor={colors.ink500}
              multiline
              maxLength={1000}
              style={[styles.input, { minHeight: 88, textAlignVertical: "top" }]}
            />
          </PanelSection>
          <PanelSection title="Model">
            <View style={{ gap: 8 }}>
              {SCENE_MODELS.map((m) => {
                const on = m.id === model.id;
                return (
                  <Pressable key={m.id} onPress={() => setSceneModel(m.id)} style={[styles.row, on && styles.rowOn]}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.rowTitle}>{m.name}</Text>
                      <Text style={styles.rowNote}>{m.blurb}</Text>
                    </View>
                    {on && <Check size={16} color={colors.brand200} />}
                  </Pressable>
                );
              })}
            </View>
          </PanelSection>
        </>
      ) : (
        <>
          <PanelSection title={kind === "intro" ? "Title" : "Closing words"}>
            <TextInput
              value={title}
              onChangeText={(v) => setWords({ ...words, [card]: v })}
              maxLength={60}
              placeholder={kind === "intro" ? "What this video shows" : "Try it free today"}
              placeholderTextColor={colors.ink500}
              style={styles.input}
            />
          </PanelSection>
          <PanelSection title="Second line (optional)">
            <TextInput
              value={line}
              onChangeText={(v) => setLines({ ...lines, [card]: v })}
              maxLength={80}
              placeholder={kind === "intro" ? "One supporting line" : "yoursite.com"}
              placeholderTextColor={colors.ink500}
              autoCapitalize={kind === "outro" ? "none" : "sentences"}
              style={styles.input}
            />
          </PanelSection>
          <PanelSection title="Style">
            <ChipGroup items={Object.keys(TITLE_STYLES)} value={style} onChange={setStyle} columns={4} />
          </PanelSection>
          <PanelSection title="Accent">
            <ColorRow value={accent} onChange={setAccent} />
          </PanelSection>
          <PanelSection title="Anything else? (optional)">
            <TextInput
              value={notes}
              onChangeText={setNotes}
              maxLength={300}
              placeholder="A chat bubble pops in beside the title"
              placeholderTextColor={colors.ink500}
              style={styles.input}
            />
          </PanelSection>
        </>
      )}

      {!fixedAspect && (
        <PanelSection title="Shape">
          <ChipGroup items={["9:16", "1:1", "16:9"]} value={aspect} onChange={(a) => setPickedAspect(a as AspectId)} />
        </PanelSection>
      )}
      <Slider label="Length" min={model.min} max={model.max} step={1} value={sec} onChange={setLength} format={(v) => `${Math.round(v)}s`} />

      <Button
        label={sending ? "Sending…" : "Generate"}
        full
        disabled={!ready || sending || allowance?.left === 0}
        onPress={go}
        style={{ marginTop: 10 }}
      />
      <Text style={styles.fine}>
        {allowance ? `${allowance.left} of ${allowance.limit} beta clips left. ` : ""}
        Only your email and what you choose here are sent, never your recording.
      </Text>
      <Pressable onPress={() => setBetaEmail("")} hitSlop={8} style={{ alignSelf: "center", marginBottom: 8 }}>
        <Text style={styles.link}>{betaEmail} · Change</Text>
      </Pressable>
    </View>
  );
}

function ClipPreview({ uri, aspect }: { uri: string; aspect: AspectId }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.play();
  });
  return (
    <View style={styles.previewWrap}>
      <VideoView player={player} nativeControls={false} contentFit="contain" style={{ height: 220, aspectRatio: aspectRatioOf(aspect) }} />
    </View>
  );
}

/** Every clip made so far. `inEditor` offers to add one to the open project. */
export function ClipList({ inEditor = false }: { inEditor?: boolean }) {
  const router = useRouter();
  const { genJobs: jobs, toast } = useStore();
  const [open, setOpen] = useState<string | null>(null);
  const [joining, setJoining] = useState<string | null>(null);
  const [pct, setPct] = useState(0);
  const [doomed, setDoomed] = useState<GenJob | null>(null);

  useEffect(() => {
    if (!joining) return;
    setPct(0);
    const timer = setInterval(() => setPct(joinProgress()), 400);
    return () => clearInterval(timer);
  }, [joining]);

  if (!jobs.length) return null;

  const add = async (job: GenJob, where: "start" | "end") => {
    setOpen(null);
    setJoining(job.id);
    try {
      await addClipToProject(job, where);
      toast(where === "start" ? "Added to the start of your video" : "Added to the end of your video", "success");
    } catch (e: any) {
      toast(e?.message ?? "The clip could not be added", "error");
    } finally {
      setJoining(null);
    }
  };

  const edit = (job: GenJob) => {
    const id = projectFromClip(job);
    if (id) router.push(`/editor/${id}`);
  };

  return (
    <PanelSection title="Your clips">
      <View style={{ gap: 8 }}>
        {jobs.map((job) => {
          const busy = job.status === "running";
          const state = busy
            ? "Being made. This can take a few minutes, and you can leave."
            : job.status === "failed"
              ? job.error
              : `${modelById(job.model).name} · ${job.durationSec}s · ${job.aspect}`;
          return (
            <View key={job.id} style={styles.clip}>
              <View style={styles.clipTop}>
                {busy ? (
                  <ActivityIndicator size="small" color={colors.teal} />
                ) : job.status === "failed" ? (
                  <TriangleAlert size={16} color="#FCA5A5" />
                ) : (
                  <Film size={16} color={colors.teal} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={styles.rowTitle} numberOfLines={1}>{job.title}</Text>
                  <Text style={styles.rowNote}>{state}</Text>
                </View>
                {job.status === "failed" && job.canRecheck ? (
                  <Pressable onPress={() => recheckJob(job.id)} hitSlop={8} accessibilityLabel="Check again">
                    <RotateCcw size={16} color={colors.ink300} />
                  </Pressable>
                ) : null}
                {!busy && joining !== job.id ? (
                  <Pressable
                    // a made clip cost money and cannot be fetched again, so
                    // ask first; a failed one has nothing to lose
                    onPress={() => (job.status === "ready" ? setDoomed(job) : deleteJob(job.id))}
                    hitSlop={8}
                    accessibilityLabel="Delete clip"
                  >
                    <Trash2 size={15} color="rgba(252,165,165,0.85)" />
                  </Pressable>
                ) : null}
              </View>

              {job.status === "ready" && job.uri ? (
                joining === job.id ? (
                  <View style={{ marginTop: 10 }}>
                    <Text style={styles.rowNote}>Adding to your video… {pct}%. Keep Screvo open.</Text>
                    <View style={styles.track}>
                      <View style={[styles.fill, { width: `${pct}%` }]} />
                    </View>
                  </View>
                ) : (
                  <>
                    {open === job.id && <ClipPreview uri={job.uri} aspect={job.aspect} />}
                    <View style={styles.actions}>
                      <Pressable onPress={() => setOpen(open === job.id ? null : job.id)} style={styles.action}>
                        <Play size={12} color={colors.ink200} />
                        <Text style={styles.actionText}>{open === job.id ? "Hide" : "Watch"}</Text>
                      </Pressable>
                      {inEditor ? (
                        (["start", "end"] as const).map((where) => (
                          <Pressable
                            key={where}
                            disabled={!!joining}
                            onPress={() => add(job, where)}
                            style={[styles.action, styles.actionMain, !!joining && { opacity: 0.4 }]}
                          >
                            <Text style={[styles.actionText, { color: "#fff" }]}>{where === "start" ? "Add to start" : "Add to end"}</Text>
                          </Pressable>
                        ))
                      ) : (
                        <Pressable onPress={() => edit(job)} style={[styles.action, styles.actionMain]}>
                          <Text style={[styles.actionText, { color: "#fff" }]}>Open in editor</Text>
                        </Pressable>
                      )}
                    </View>
                  </>
                )
              ) : null}
            </View>
          );
        })}
      </View>
      <ConfirmDialog
        open={!!doomed}
        title="Delete this clip?"
        body="It is removed from this list and cannot be made again without using another beta clip. Videos you already added it to keep it."
        confirmLabel="Delete"
        danger
        onCancel={() => setDoomed(null)}
        onConfirm={() => {
          if (doomed) deleteJob(doomed.id);
          setDoomed(null);
        }}
      />
    </PanelSection>
  );
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderColor: "rgba(255,255,255,0.1)", backgroundColor: colors.ink800, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 11, fontSize: 14, color: "#fff" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderColor: "rgba(255,255,255,0.08)", backgroundColor: "rgba(255,255,255,0.03)", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10 },
  rowOn: { borderColor: colors.brand, backgroundColor: "rgba(91,95,209,0.12)" },
  rowTitle: { color: "#fff", fontWeight: "800", fontSize: 13 },
  rowNote: { color: colors.ink400, fontSize: 11, lineHeight: 15, marginTop: 1 },
  fine: { color: colors.ink500, fontSize: 11, lineHeight: 16, textAlign: "center", marginTop: 8, marginBottom: 8 },
  setup: { alignItems: "center", borderRadius: 20, borderWidth: 1, borderColor: "rgba(91,95,209,0.35)", backgroundColor: "rgba(91,95,209,0.1)", padding: 20 },
  setupError: { color: "#FCA5A5", fontSize: 12, lineHeight: 17, textAlign: "center", marginTop: 8 },
  link: { color: colors.brand200, fontSize: 12, fontWeight: "700" },
  setupTitle: { color: "#fff", fontWeight: "800", fontSize: 15, marginTop: 8 },
  setupBody: { color: colors.ink300, fontSize: 12.5, lineHeight: 18, textAlign: "center", marginTop: 4 },
  clip: { borderWidth: 1, borderColor: "rgba(255,255,255,0.08)", backgroundColor: "rgba(255,255,255,0.03)", borderRadius: 16, padding: 12 },
  clipTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  previewWrap: { marginTop: 10, borderRadius: 12, overflow: "hidden", backgroundColor: "#000", alignItems: "center" },
  actions: { flexDirection: "row", gap: 8, marginTop: 10 },
  action: { flex: 1, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", borderRadius: 12, paddingVertical: 9, backgroundColor: "rgba(255,255,255,0.06)" },
  actionMain: { backgroundColor: colors.brand },
  actionText: { color: colors.ink200, fontSize: 12, fontWeight: "800" },
  track: { height: 6, borderRadius: 3, backgroundColor: "rgba(255,255,255,0.1)", marginTop: 8, overflow: "hidden" },
  fill: { height: 6, borderRadius: 3, backgroundColor: colors.teal },
});
