import { createNavigationContainerRef, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { useAppStore } from "../state/store";
import { ConsentScreen } from "../screens/ConsentScreen";
import { ChatRoomScreen } from "../screens/ChatRoomScreen";
import { ChatScreen } from "../screens/ChatScreen";
import { DiscoverScreen } from "../screens/DiscoverScreen";
import { HomeScreen } from "../screens/HomeScreen";
import { LoginScreen } from "../screens/LoginScreen";
import { AppearanceScreen } from "../screens/AppearanceScreen";
import { AppVersionScreen } from "../screens/AppVersionScreen";
import { BackgroundLocationScreen } from "../screens/BackgroundLocationScreen";
import { ProfileDetailsScreen } from "../screens/ProfileDetailsScreen";
import { ProfileScreen } from "../screens/ProfileScreen";
import { VisitsScreen } from "../screens/VisitsScreen";
import { NotificationsScreen } from "../screens/NotificationsScreen";
import { PerformanceScreen } from "../screens/PerformanceScreen";
import type { ChatConversation } from "../chat/types";
import { useTheme } from "../theme";
import { recordPerformance } from "../telemetry/performance";

export type RootStackParamList = {
  Home: undefined;
  Visits: undefined;
  Chat: undefined;
  ChatRoom: { conversation: ChatConversation };
  Discover: undefined;
  Profile: undefined;
  Notifications: undefined;
  Performance: undefined;
  ProfileDetails: undefined;
  Appearance: undefined;
  BackgroundLocation: undefined;
  AppVersion: undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();
const navigationRef = createNavigationContainerRef<RootStackParamList>();
let previousRouteName: string | undefined;

function recordRenderedRoute() {
  const routeName = navigationRef.getCurrentRoute()?.name;
  if (!routeName || routeName === previousRouteName) return;
  previousRouteName = routeName;
  const startedAt = globalThis.performance?.now?.() ?? Date.now();
  requestAnimationFrame(() => requestAnimationFrame(() => recordPerformance({
    kind: "MOBILE_SCREEN",
    name: routeName,
    durationMs: (globalThis.performance?.now?.() ?? Date.now()) - startedAt,
    success: true,
  })));
}

export function AppNavigation() {
  const authenticated = useAppStore((state) => state.authenticated);
  const consented = useAppStore((state) => state.consented);
  const c = useTheme();

  if (!authenticated) return <LoginScreen />;
  if (!consented) return <ConsentScreen />;

  return (
    <NavigationContainer ref={navigationRef} onReady={recordRenderedRoute} onStateChange={recordRenderedRoute}>
      <Stack.Navigator
        screenOptions={{
          animation: "fade_from_bottom",
          animationDuration: 180,
          contentStyle: { backgroundColor: c.bg },
          gestureEnabled: true,
          headerShown: false,
        }}
      >
        <Stack.Screen component={HomeScreen} name="Home" />
        <Stack.Screen component={VisitsScreen} name="Visits" />
        <Stack.Screen component={ChatScreen} name="Chat" />
        <Stack.Screen component={ChatRoomScreen} name="ChatRoom" />
        <Stack.Screen component={DiscoverScreen} name="Discover" />
        <Stack.Screen component={ProfileScreen} name="Profile" />
        <Stack.Screen component={NotificationsScreen} name="Notifications" />
        <Stack.Screen component={PerformanceScreen} name="Performance" />
        <Stack.Screen component={ProfileDetailsScreen} name="ProfileDetails" />
        <Stack.Screen component={AppearanceScreen} name="Appearance" />
        <Stack.Screen component={BackgroundLocationScreen} name="BackgroundLocation" />
        <Stack.Screen component={AppVersionScreen} name="AppVersion" />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
