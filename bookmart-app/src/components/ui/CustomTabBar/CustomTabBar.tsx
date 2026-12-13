import React, { memo, useEffect, useRef, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, {
  Easing,
  interpolate,
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { COLORS } from "@/constants/colors";
import { rem } from "@/utils/responsive";
import { switchPlatformMode, type PlatformMode } from "@/utils/platformMode";
import { styles } from "./CustomTabBar.style";

// Props passed by expo-router's <Tabs tabBar={...}> (SDK 58+): there is no `navigation`
// object any more; tab presses go through `emitter` and `navigateToTab`.
export interface CustomTabBarProps {
  state: any;
  descriptors: any;
  emitter: any;
  navigateToTab: (routeKey: string) => void;
}

interface AnimatedTabItemProps {
  route: any;
  isFocused: boolean;
  options: any;
  onPress: () => void;
  onLongPress: () => void;
}

type IconName = keyof typeof Ionicons.glyphMap;

// Tabs of each side, in order (see app/(tabs)/_layout.tsx and app/(store)/_layout.tsx).
const MODE_TABS: Record<PlatformMode, { name: string; icon: IconName; iconActive: IconName }[]> = {
  C2C: [
    { name: "home", icon: "home-outline", iconActive: "home" },
    { name: "create", icon: "add-circle-outline", iconActive: "add-circle" },
    { name: "analytics", icon: "bar-chart-outline", iconActive: "bar-chart" },
    { name: "profile", icon: "person-outline", iconActive: "person" },
  ],
  B2C: [
    { name: "shop", icon: "storefront-outline", iconActive: "storefront" },
    { name: "cart", icon: "cart-outline", iconActive: "cart" },
    { name: "orders", icon: "receipt-outline", iconActive: "receipt" },
    { name: "account", icon: "person-outline", iconActive: "person" },
  ],
};

// The floating button shows where it takes you.
const SWITCH_BUTTON: Record<PlatformMode, { icon: IconName; label: string }> = {
  C2C: { icon: "storefront", label: "Switch to Bookmart Store" },
  B2C: { icon: "people", label: "Switch to Marketplace" },
};

const STORE_ROUTES = new Set(MODE_TABS.B2C.map((t) => t.name));

function tabIcon(routeName: string, focused: boolean): IconName {
  const name = routeName.toLowerCase();
  const tab = [...MODE_TABS.C2C, ...MODE_TABS.B2C].find((t) => t.name === name);
  if (!tab) return focused ? "home" : "home-outline";
  return focused ? tab.iconActive : tab.icon;
}

// Fluid bubble spring configuration (buoyant and smooth)
const BUBBLE_SPRING = {
  damping: 14,
  stiffness: 145,
  mass: 0.75,
};

const BUBBLE_WOBBLE = {
  damping: 10,
  stiffness: 160,
  mass: 0.6,
};

const MORPH_MS = 620;

// When the last switch happened: the next side's bar then starts in its final pose
// (no pop-in), so the hand-off between the two tab bars is seamless.
let lastSwitchAt = 0;
const justSwitched = () => Date.now() - lastSwitchAt < 2500;
const MORPH_EASING = Easing.bezier(0.65, 0, 0.35, 1);

const AnimatedTabItem: React.FC<AnimatedTabItemProps> = memo(({ route, isFocused, options, onPress, onLongPress }) => {
  const scale = useSharedValue(isFocused ? 1.14 : 1.0);
  const pressedScale = useSharedValue(1.0);

  useEffect(() => {
    if (isFocused) {
      // Soft bubble pop & float
      scale.value = withSequence(
        withTiming(0.9, { duration: 70, easing: Easing.out(Easing.quad) }),
        withSpring(1.2, BUBBLE_WOBBLE),
        withSpring(1.14, BUBBLE_SPRING)
      );
    } else {
      scale.value = withSpring(1.0, BUBBLE_SPRING);
    }
  }, [isFocused]);

  const animatedIconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value * pressedScale.value }],
  }));

  const handlePressIn = () => {
    pressedScale.value = withTiming(0.86, { duration: 70, easing: Easing.out(Easing.quad) });
  };

  const handlePressOut = () => {
    pressedScale.value = withSpring(1.0, BUBBLE_SPRING);
  };

  const color = isFocused ? COLORS.primary : COLORS.textMuted;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={isFocused ? { selected: true } : {}}
      accessibilityLabel={options.tabBarAccessibilityLabel}
      testID={options.tabBarButtonTestID || (options as any).tabBarTestID}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      onLongPress={onLongPress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      style={styles.tabItem}
    >
      <Animated.View style={[styles.iconWrapper, animatedIconStyle]}>
        <Ionicons name={tabIcon(route.name, isFocused)} size={rem(1.5)} color={color} />
      </Animated.View>
    </Pressable>
  );
});

/**
 * Floating tab bar with a round switch button beside it.
 * Tapping the button morphs it into the other side's tab bar while the current bar
 * shrinks into the button, then opens that side (Marketplace ⇄ Bookmart Store).
 */
const CustomTabBar: React.FC<CustomTabBarProps> = memo(({ state, descriptors, emitter, navigateToTab }) => {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const previousIndex = useRef<number>(state.index);
  const [switching, setSwitching] = useState(false);

  const mode: PlatformMode = state.routes.some((r: any) => STORE_ROUTES.has(r.name.toLowerCase())) ? "B2C" : "C2C";
  const target: PlatformMode = mode === "C2C" ? "B2C" : "C2C";

  // Geometry: [ tab bar ][gap][ switch button ], centered as one group.
  const barHeight = rem(3.6);
  const gap = rem(0.55);
  const groupWidth = Math.min(screenWidth * 0.9, rem(27));
  const barWidth = groupWidth - gap - barHeight;
  const buttonLeft = barWidth + gap;
  const bottomMargin = insets.bottom > 0 ? insets.bottom + rem(1.25) : rem(1.0);

  const routeCount = state.routes.length;
  const tabWidth = barWidth / routeCount;
  const pillWidth = Math.min(tabWidth * 0.82, rem(3.4));

  // ── Sliding bubble behind the focused tab ──
  const pillTranslateX = useSharedValue(state.index * tabWidth + (tabWidth - pillWidth) / 2);
  const pillScaleX = useSharedValue(1.0);
  const pillScaleY = useSharedValue(1.0);

  useEffect(() => {
    const targetX = state.index * tabWidth + (tabWidth - pillWidth) / 2;
    const indexDiff = Math.abs(state.index - previousIndex.current);

    if (indexDiff > 0) {
      // Liquid bubble stretch & squash morphing
      const stretchAmount = Math.min(1.0 + indexDiff * 0.16, 1.42);
      const squashAmount = Math.max(1.0 - indexDiff * 0.09, 0.78);

      pillTranslateX.value = withSpring(targetX, BUBBLE_SPRING);
      pillScaleX.value = withSequence(
        withTiming(stretchAmount, { duration: 130, easing: Easing.bezier(0.25, 0.1, 0.25, 1) }),
        withSpring(0.93, BUBBLE_WOBBLE),
        withSpring(1.0, BUBBLE_SPRING)
      );
      pillScaleY.value = withSequence(
        withTiming(squashAmount, { duration: 130, easing: Easing.bezier(0.25, 0.1, 0.25, 1) }),
        withSpring(1.1, BUBBLE_WOBBLE),
        withSpring(1.0, BUBBLE_SPRING)
      );
      previousIndex.current = state.index;
    } else {
      pillTranslateX.value = withSpring(targetX, BUBBLE_SPRING);
    }
  }, [state.index, tabWidth, pillWidth]);

  const animatedPillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pillTranslateX.value }, { scaleX: pillScaleX.value }, { scaleY: pillScaleY.value }],
    width: pillWidth,
  }));

  // ── Switch morph: 0 = this side, 1 = the other side ──
  const morph = useSharedValue(0);
  const buttonPress = useSharedValue(1);
  const [skipIntro] = useState(justSwitched);
  const buttonIntro = useSharedValue(skipIntro ? 1 : 0);

  // The button pops in gently when the bar first appears (not right after a switch).
  useEffect(() => {
    if (!skipIntro) buttonIntro.value = withSpring(1, BUBBLE_WOBBLE);
  }, [skipIntro]);

  const onSwitch = () => {
    if (switching) return;
    setSwitching(true);
    lastSwitchAt = Date.now() + MORPH_MS;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    morph.value = withTiming(1, { duration: MORPH_MS, easing: MORPH_EASING });
    // Open the other side once the morph has finished; its tab bar starts exactly where this one ends.
    setTimeout(() => {
      Haptics.selectionAsync();
      switchPlatformMode(target);
    }, MORPH_MS + 20);
  };

  // Current bar: shrinks to the right into the round button and turns teal.
  const barStyle = useAnimatedStyle(() => ({
    left: interpolate(morph.value, [0, 1], [0, buttonLeft]),
    width: interpolate(morph.value, [0, 1], [barWidth, barHeight]),
    backgroundColor: interpolateColor(morph.value, [0.35, 1], [COLORS.white, COLORS.primary]),
    transform: [{ scaleY: interpolate(morph.value, [0, 0.5, 1], [1, 0.9, 1]) }],
  }));
  const barContentStyle = useAnimatedStyle(() => ({
    opacity: interpolate(morph.value, [0, 0.25], [1, 0], "clamp"),
  }));
  const barNewIconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(morph.value, [0.7, 1], [0, 1], "clamp"),
    transform: [{ scale: interpolate(morph.value, [0.7, 1], [0.4, 1], "clamp") }],
  }));

  // Round button: grows to the left into the other side's tab bar and turns white.
  const buttonStyle = useAnimatedStyle(() => ({
    left: interpolate(morph.value, [0, 1], [buttonLeft, 0]),
    width: interpolate(morph.value, [0, 1], [barHeight, barWidth]),
    backgroundColor: interpolateColor(morph.value, [0, 0.65], [COLORS.primary, COLORS.white]),
    transform: [
      { scale: buttonPress.value * interpolate(buttonIntro.value, [0, 1], [0.6, 1]) },
      { scaleY: interpolate(morph.value, [0, 0.5, 1], [1, 1.06, 1]) },
    ],
    opacity: interpolate(buttonIntro.value, [0, 1], [0, 1]),
  }));
  const buttonIconStyle = useAnimatedStyle(() => ({
    opacity: interpolate(morph.value, [0, 0.25], [1, 0], "clamp"),
    transform: [{ rotate: `${interpolate(morph.value, [0, 0.4], [0, -90], "clamp")}deg` }],
  }));
  const previewStyle = useAnimatedStyle(() => ({
    opacity: interpolate(morph.value, [0.6, 1], [0, 1], "clamp"),
    transform: [{ translateY: interpolate(morph.value, [0.6, 1], [8, 0], "clamp") }],
  }));

  // Preview of the other side's bar (its first tab focused, as it opens).
  const targetTabs = MODE_TABS[target];
  const previewTabWidth = barWidth / targetTabs.length;
  const previewPillWidth = Math.min(previewTabWidth * 0.82, rem(3.4));

  return (
    <View
      pointerEvents="box-none"
      style={[styles.group, { bottom: bottomMargin, width: groupWidth, height: barHeight }]}
    >
      {/* Current side's tab bar */}
      <Animated.View style={[styles.container, barStyle]}>
        <Animated.View style={[styles.row, barContentStyle]} pointerEvents={switching ? "none" : "auto"}>
          <Animated.View style={[styles.slidingPill, animatedPillStyle]} />
          {state.routes.map((route: any, index: number) => {
            const { options } = descriptors[route.key];
            const isFocused = state.index === index;

            const onPress = () => {
              const event = emitter.emit({
                type: "tabPress",
                target: route.key,
                canPreventDefault: true,
              });
              if (!isFocused && !event.defaultPrevented) {
                navigateToTab(route.key);
              }
            };

            const onLongPress = () => {
              emitter.emit({ type: "tabLongPress", target: route.key });
            };

            return (
              <AnimatedTabItem
                key={route.key}
                route={route}
                isFocused={isFocused}
                options={options}
                onPress={onPress}
                onLongPress={onLongPress}
              />
            );
          })}
        </Animated.View>
        {/* Becomes the other side's switch button */}
        <Animated.View pointerEvents="none" style={[styles.centerIcon, barNewIconStyle]}>
          <Ionicons name={SWITCH_BUTTON[target].icon} size={rem(1.45)} color={COLORS.white} />
        </Animated.View>
      </Animated.View>

      {/* Floating switch button */}
      <Animated.View style={[styles.container, styles.switchButton, buttonStyle]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={SWITCH_BUTTON[mode].label}
          disabled={switching}
          onPress={onSwitch}
          onPressIn={() => {
            buttonPress.value = withTiming(0.9, { duration: 80 });
          }}
          onPressOut={() => {
            buttonPress.value = withSpring(1, BUBBLE_WOBBLE);
          }}
          style={styles.switchPressable}
        >
          <Animated.View style={buttonIconStyle}>
            <Ionicons name={SWITCH_BUTTON[mode].icon} size={rem(1.45)} color={COLORS.white} />
          </Animated.View>
        </Pressable>

        {/* The other side's tabs fade in as the button becomes a bar */}
        <Animated.View pointerEvents="none" style={[styles.preview, { width: barWidth }, previewStyle]}>
          <View
            style={[
              styles.slidingPill,
              { width: previewPillWidth, transform: [{ translateX: (previewTabWidth - previewPillWidth) / 2 }] },
            ]}
          />
          {targetTabs.map((t, i) => (
            <View key={t.name} style={styles.tabItem}>
              <View style={[styles.iconWrapper, i === 0 && { transform: [{ scale: 1.14 }] }]}>
                <Ionicons
                  name={i === 0 ? t.iconActive : t.icon}
                  size={rem(1.5)}
                  color={i === 0 ? COLORS.primary : COLORS.textMuted}
                />
              </View>
            </View>
          ))}
        </Animated.View>
      </Animated.View>
    </View>
  );
});

export default CustomTabBar;
