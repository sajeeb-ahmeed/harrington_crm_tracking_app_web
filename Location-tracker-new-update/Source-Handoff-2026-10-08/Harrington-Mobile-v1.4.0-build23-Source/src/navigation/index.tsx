import { createNavigationContainerRef, NavigationContainer } from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { colors } from "../components/ui";
import { useAppStore } from "../state/store";
import { ConsentScreen } from "../screens/ConsentScreen";
import { ChatRoomScreen } from "../screens/ChatRoomScreen";
import { ChatScreen } from "../screens/ChatScreen";
import { DiscoverScreen } from "../screens/DiscoverScreen";
import { HomeScreen } from "../screens/HomeScreen";
import { LoginScreen } from "../screens/LoginScreen";
import { ProfileScreen } from "../screens/ProfileScreen";
import { VisitsScreen } from "../screens/VisitsScreen";
import { NotificationsScreen } from "../screens/NotificationsScreen";
import { PerformanceScreen } from "../screens/PerformanceScreen";
import type { ChatConversation } from "../chat/types";
import { fonts } from "../theme/typography";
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

  if (!authenticated) return <LoginScreen />;
  if (!consented) return <ConsentScreen />;

  return (
    <NavigationContainer ref={navigationRef} onReady={recordRenderedRoute} onStateChange={recordRenderedRoute}>
      <Stack.Navigator
        screenOptions={{
          animation: "fade_from_bottom",
          animationDuration: 180,
          contentStyle: { backgroundColor: colors.paper },
          gestureEnabled: true,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: colors.paper },
          headerTintColor: colors.navy,
          headerTitleStyle: { fontFamily: fonts.bold },
        }}
      >
        <Stack.Screen
          component={HomeScreen}
          name="Home"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          component={VisitsScreen}
          name="Visits"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          component={ChatScreen}
          name="Chat"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          component={ChatRoomScreen}
          name="ChatRoom"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          component={DiscoverScreen}
          name="Discover"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          component={ProfileScreen}
          name="Profile"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          component={NotificationsScreen}
          name="Notifications"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          component={PerformanceScreen}
          name="Performance"
          options={{ headerShown: false }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
