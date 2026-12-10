import React from "react";
import { View } from "react-native";
import { ClipList, GenerateForm } from "@/components/Generate";
import { useStore } from "@/store/useStore";
import { projectAspect } from "@/lib/aspect";
import { EmptyNote } from "./common";

/** Makes an intro, outro or scene and adds it to either end of the open project. */
export function GeneratePanel() {
  const p = useStore((s) => s.projects.find((x) => x.id === s.editorId));
  if (!p) return <EmptyNote>No project open.</EmptyNote>;
  if (!p.sourceUri) {
    return <EmptyNote>This sample has no video file to add clips to. Open one of your own videos.</EmptyNote>;
  }
  return (
    <View>
      <ClipList inEditor />
      <GenerateForm kinds={["intro", "outro", "video"]} aspect={projectAspect(p)} name={p.name} />
    </View>
  );
}
