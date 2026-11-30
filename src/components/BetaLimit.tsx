import React from "react";
import { View, Text, StyleSheet, Pressable } from "react-native";
import { useRouter } from "expo-router";
import { Lock } from "lucide-react-native";
import { useStore } from "@/store/useStore";
import { BETA_VIDEO_LIMIT, BETA_LIMIT_MESSAGE, videosLeft } from "@/lib/beta";
import { colors } from "@/theme/tokens";

/** How many beta videos this install has left. */
export function useVideosLeft(): number {
  return videosLeft(useStore((s) => s.videosCreated));
}

/** "2 of 3 beta videos left", shown where a new video starts. */
export function VideosLeftLine() {
  const left = useVideosLeft();
  if (!isFinite(BETA_VIDEO_LIMIT)) return null;
  return (
    <Text style={[styles.line, left === 0 && { color: "#FCA5A5" }]}>
      {left} of {BETA_VIDEO_LIMIT} beta {BETA_VIDEO_LIMIT === 1 ? "video" : "videos"} left
    </Text>
  );
}

/** Stands in for the record and upload controls once the beta videos are used up. */
export function BetaLimitReached() {
  const router = useRouter();
  return (
    <View style={styles.card}>
      <View style={styles.icon}>
        <Lock size={20} color={colors.brand200} />
      </View>
      <Text style={styles.title}>Beta limit reached</Text>
      <Text style={styles.body}>{BETA_LIMIT_MESSAGE}</Text>
      <Pressable onPress={() => router.push("/projects")} style={styles.btn}>
        <Text style={styles.btnText}>Go to my videos</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { color: colors.ink400, fontSize: 12, fontWeight: "700", marginBottom: 12 },
  card: {
    marginTop: 16,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(91,95,209,0.35)",
    backgroundColor: "rgba(91,95,209,0.1)",
    padding: 20,
    alignItems: "center",
    gap: 8,
  },
  icon: { width: 44, height: 44, borderRadius: 14, backgroundColor: "rgba(91,95,209,0.2)", alignItems: "center", justifyContent: "center" },
  title: { color: "#fff", fontSize: 16, fontWeight: "800", marginTop: 4 },
  body: { color: colors.ink300, fontSize: 13, lineHeight: 19, textAlign: "center" },
  btn: { marginTop: 8, backgroundColor: colors.brand, borderRadius: 12, paddingHorizontal: 18, paddingVertical: 10 },
  btnText: { color: "#fff", fontSize: 13, fontWeight: "800" },
});
