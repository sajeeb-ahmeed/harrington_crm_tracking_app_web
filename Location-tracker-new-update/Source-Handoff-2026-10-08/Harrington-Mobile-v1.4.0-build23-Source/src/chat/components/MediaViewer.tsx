import Feather from "@expo/vector-icons/Feather";
import { VideoView, useVideoPlayer } from "expo-video";
import { useMemo } from "react";
import { Image, Modal, Pressable, StatusBar, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Session } from "../../auth/session";
import { AuthenticatedImage } from "../../components/AuthenticatedImage";
import { ENV } from "../../config/env";
import type { ChatAttachment } from "../types";

const pathOf = (attachment: ChatAttachment) => `/api/chat-attachments?id=${encodeURIComponent(attachment.id)}`;

function Video({ attachment }: { attachment: ChatAttachment }) {
  const source = useMemo(() => attachment.localUri
    ? { uri: attachment.localUri }
    : { uri: `${ENV.BASE_URL}${pathOf(attachment)}`, headers: { Authorization: `Bearer ${Session.getAccess() ?? ""}` }, contentType: "progressive" as const }, [attachment]);
  const player = useVideoPlayer(source, (instance) => { instance.play(); });
  return <VideoView contentFit="contain" nativeControls player={player} style={styles.fill} surfaceType="textureView" />;
}

/** One photo or video over the whole screen. */
export function MediaViewer({ attachment, onClose }: { attachment: ChatAttachment | null; onClose: () => void }) {
  return (
    <Modal animationType="fade" navigationBarTranslucent onRequestClose={onClose} statusBarTranslucent visible={Boolean(attachment)}>
      {attachment ? <StatusBar barStyle="light-content" /> : null}
      <SafeAreaView style={styles.screen}>
        {attachment ? (
          <View style={styles.fill}>
            {attachment.mimeType.startsWith("video/") ? <Video attachment={attachment} />
              : attachment.localUri ? <Image resizeMode="contain" source={{ uri: attachment.localUri }} style={styles.fill} />
                : <AuthenticatedImage cacheKey={attachment.id} path={pathOf(attachment)} resizeMode="contain" style={styles.fill} />}
          </View>
        ) : null}
        <Pressable accessibilityLabel="Close" accessibilityRole="button" hitSlop={10} onPress={onClose} style={styles.close}><Feather color="#FFFFFF" name="x" size={24} /></Pressable>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { backgroundColor: "#000000", flex: 1 },
  fill: { flex: 1, width: "100%" },
  close: { alignItems: "center", backgroundColor: "rgba(0,0,0,0.5)", borderRadius: 22, height: 44, justifyContent: "center", left: 14, position: "absolute", top: 48, width: 44 },
});
