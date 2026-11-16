import React from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { ArchiveRestore, Crosshair, Scissors, ListX, Sparkles, Ruler } from "lucide-react-native";
import { useStore } from "@/store/useStore";
import { sourceStartOf, spanTitle } from "@/lib/removed";
import type { RemovedSpan } from "@/lib/types";
import { fmtTime } from "@/lib/format";
import { colors } from "@/theme/tokens";
import { EmptyNote } from "./common";

const REASON_ICON: Record<NonNullable<RemovedSpan["reason"]>, any> = {
  summary: Sparkles,
  step: ListX,
  clip: Scissors,
  trim: Ruler,
};

/** what the archive holds besides the footage, in a few words */
function contents(span: RemovedSpan): string {
  const c = span.content;
  if (!c) return "";
  const bits: string[] = [];
  const n = (k: number, one: string, many: string) => k && bits.push(`${k} ${k === 1 ? one : many}`);
  n(c.chapters.length, "step", "steps");
  n(c.script.length, "narration line", "narration lines");
  n(c.subtitles.length, "caption", "captions");
  n(c.effects.length, "effect", "effects");
  n(c.touchpoints.length, "touchpoint", "touchpoints");
  n(c.nested.length, "earlier cut", "earlier cuts");
  return bits.join(" · ");
}

/**
 * Everything taken out of this video — by a summary, a deleted step or clip,
 * or a trim — with a way to put each one back where it came from.
 */
export function RemovedPanel() {
  const { editing, restoreRemoved, seek } = useStore();
  const p = editing();
  const list = (p?.removed ?? []).filter((r): r is RemovedSpan & { id: string } => !!r.id);
  if (!p || list.length === 0)
    return <EmptyNote>Nothing is cut out right now. Footage a summary leaves out, and anything you delete or trim, is kept here so you can put it back.</EmptyNote>;

  const all = p.removed ?? [];
  const total = list.reduce((a, r) => a + r.len, 0);

  return (
    <View style={{ gap: 10 }}>
      <Text style={styles.lead}>
        {fmtTime(total)} of the recording is out of this edit. Putting a cut back drops it in at the same point on the
        timeline, with the steps, narration and effects it had.
      </Text>
      {list.map((r) => {
        const Icon = (r.reason && REASON_ICON[r.reason]) || Scissors;
        const extra = contents(r);
        const src = sourceStartOf(all, all.indexOf(r));
        return (
          <View key={r.id} style={styles.card}>
            <View style={styles.row}>
              <View style={styles.icon}>
                <Icon size={15} color={colors.brand200} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.title} numberOfLines={2}>{spanTitle(r)}</Text>
                <Text style={styles.meta}>
                  {r.len.toFixed(1)}s · goes back at {fmtTime(r.at)} · recording {fmtTime(src)}–{fmtTime(src + r.len)}
                </Text>
                {extra ? <Text style={styles.meta}>{extra}</Text> : null}
              </View>
            </View>
            <View style={styles.actions}>
              <Pressable onPress={() => seek(r.at)} style={styles.ghostBtn}>
                <Crosshair size={13} color={colors.ink300} />
                <Text style={styles.ghostText}>Show spot</Text>
              </Pressable>
              <Pressable onPress={() => restoreRemoved(r.id)} style={styles.primaryBtn}>
                <ArchiveRestore size={13} color="#fff" />
                <Text style={styles.primaryText}>Put back</Text>
              </Pressable>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  lead: { color: colors.ink400, fontSize: 12, lineHeight: 18 },
  card: { borderRadius: 16, borderWidth: 1, borderColor: "rgba(255,255,255,0.08)", backgroundColor: "rgba(255,255,255,0.03)", padding: 12, gap: 10 },
  row: { flexDirection: "row", gap: 10, alignItems: "flex-start" },
  icon: { width: 30, height: 30, borderRadius: 10, backgroundColor: "rgba(91,95,209,0.18)", alignItems: "center", justifyContent: "center" },
  title: { color: "#fff", fontSize: 13, fontWeight: "800" },
  meta: { color: colors.ink400, fontSize: 11, marginTop: 3 },
  actions: { flexDirection: "row", justifyContent: "flex-end", gap: 8 },
  ghostBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: "rgba(255,255,255,0.06)" },
  ghostText: { color: colors.ink300, fontSize: 12, fontWeight: "700" },
  primaryBtn: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: colors.brand },
  primaryText: { color: "#fff", fontSize: 12, fontWeight: "800" },
});
