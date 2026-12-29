import React, { memo, useEffect, useRef, useState } from "react";
import { Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { REVEAL_AFTER_SWITCH, isModeTransitionRunning, runModeTransition } from "@/components/ui/ModeTransition";
import { COLORS } from "@/constants/colors";
import { rem } from "@/utils/responsive";
import { type PlatformMode } from "@/utils/platformMode";
import AnimatedTabIcon, { hasAnimatedIcon } from "./AnimatedTabIcon";
import { styles } from "./CustomTabBar.style";

// Props passed by expo-router's <Tabs tabBar={...}> (SDK 58+): there is no `navigation`
// object any more; tab presses go through `emitter` and `navigateToTab`.
export interface CustomTabBarProps {
  state: any;
  descriptors: any;
  emitter: any;
  navigateToTab: (routeKey: string) => void;
}

type IconName = keyof typeof Ionicons.glyphMap;

// Tabs of each side (see app/(tabs)/_layout.tsx and app/(store)/_layout.tsx).
const TAB_ICONS: Record<string, { icon: IconName; iconActive: IconName }> = {
  home: { icon: "home-outline", iconActive: "home" },
  create: { icon: "add-circle-outline", iconActive: "add-circle" },
  analytics: { icon: "bar-chart-outline", iconActive: "bar-chart" },
  profile: { icon: "person-outline", iconActive: "person" },
  shop: { icon: "storefront-outline", iconActive: "storefront" },
  cart: { icon: "cart-outline", iconActive: "cart" },
  orders: { icon: "receipt-outline", iconActive: "receipt" },
  account: { icon: "person-outline", iconActive: "person" },
};
const STORE_ROUTES = new Set(["shop", "cart", "orders", "account"]);

// The floating button shows where it takes you.
const SWITCH_BUTTON: Record<PlatformMode, { icon: IconName; label: string }> = {
  C2C: { icon: "storefront", label: "Switch to Bookmart Store" },
  B2C: { icon: "people", label: "Switch to Marketplace" },
};

// Fluid bubble spring configuration (buoyant and smooth)
const BUBBLE_SPRING = { damping: 14, stiffness: 145, mass: 0.75 };
const BUBBLE_WOBBLE = { damping: 10, stiffness: 160, mass: 0.6 };
const POP_SPRING = { damping: 9, stiffness: 180, mass: 0.7 };

// A bar mounted right after a switch plays its entrance as the portal opens up.
let lastSwitchAt = 0;
const justSwitched = () => Date.now() - lastSwitchAt < 3000;
const ENTRANCE_DELAY = REVEAL_AFTER_SWITCH + 120;
const ICON_STAGGER = 70;

interface AnimatedTabItemProps {
  route: any;
  index: number;
  isFocused: boolean;
  options: any;
  entering: boolean;
  leaving: boolean;
  onPress: () => void;
  onLongPress: () => void;
}

const AnimatedTabItem: React.FC<AnimatedTabItemProps> = memo(
  ({ route, index, isFocused, options, entering, leaving, onPress, onLongPress }) => {
    const scale = useSharedValue(isFocused ? 1.14 : 1.0);
    const pressedScale = useSharedValue(1.0);
    // 1 = in place; 0 = hidden (dropped into the switch button / not popped in yet).
    const appear = useSharedValue(entering ? 0 : 1);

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

    // Pop in one by one after a switch.
    useEffect(() => {
      if (entering) appear.value = withDelay(ENTRANCE_DELAY + index * ICON_STAGGER, withSpring(1, POP_SPRING));
    }, [entering]);

    // Drop one by one into the switch button.
    useEffect(() => {
      if (leaving)
        appear.value = withDelay(
          (3 - Math.min(index, 3)) * 45,
          withTiming(0, { duration: 220, easing: Easing.in(Easing.back(2)) })
        );
    }, [leaving]);

    const animatedIconStyle = useAnimatedStyle(() => ({
      opacity: interpolate(appear.value, [0, 0.4], [0, 1], "clamp"),
      transform: [
        { translateY: interpolate(appear.value, [0, 1], [22, 0]) },
        { rotate: `${interpolate(appear.value, [0, 1], [-25, 0])}deg` },
        { scale: scale.value * pressedScale.value * interpolate(appear.value, [0, 1], [0.3, 1]) },
      ],
    }));

    const name = route.name.toLowerCase();
    const icons = TAB_ICONS[name] ?? TAB_ICONS.home;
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
        onPressIn={() => {
          pressedScale.value = withTiming(0.86, { duration: 70, easing: Easing.out(Easing.quad) });
        }}
        onPressOut={() => {
          pressedScale.value = withSpring(1.0, BUBBLE_SPRING);
        }}
        style={styles.tabItem}
      >
        <Animated.View style={[styles.iconWrapper, animatedIconStyle]}>
          {hasAnimatedIcon(name) ? (
            <AnimatedTabIcon route={name} focused={isFocused} size={rem(1.6)} />
          ) : (
            <Ionicons name={isFocused ? icons.iconActive : icons.icon} size={rem(1.5)} color={color} />
          )}
        </Animated.View>
      </Pressable>
    );
  }
);

/**
 * Floating tab bar with a round switch button beside it. Tapping the button drops the
 * tabs into it and opens a "portal" (see ModeTransition) into the other side.
 */
const CustomTabBar: React.FC<CustomTabBarProps> = memo(({ state, descriptors, emitter, navigateToTab }) => {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const previousIndex = useRef<number>(state.index);
  const buttonRef = useRef<any>(null); // host element: has measureInWindow
  const [leaving, setLeaving] = useState(false);
  const [entering] = useState(justSwitched);

  const mode: PlatformMode = state.routes.some((r: any) => STORE_ROUTES.has(r.name.toLowerCase())) ? "B2C" : "C2C";
  const target: PlatformMode = mode === "C2C" ? "B2C" : "C2C";

  // Geometry: [ tab bar ][gap][ switch button ], centered as one group.
  const barHeight = rem(3.6);
  const gap = rem(0.55);
  const groupWidth = Math.min(screenWidth * 0.9, rem(27));
  const barWidth = groupWidth - gap - barHeight;
  const bottomMargin = insets.bottom > 0 ? insets.bottom + rem(1.25) : rem(1.0);

  const routeCount = state.routes.length;
  const tabWidth = barWidth / routeCount;
  const pillWidth = Math.min(tabWidth * 0.82, rem(3.4));
  // Plain numbers only inside useAnimatedStyle: it runs on the UI thread, where app
  // functions such as rem() can't be called.
  const riseOffset = rem(4.5);

  // ── Sliding bubble behind the focused tab ──
  const pillTranslateX = useSharedValue(state.index * tabWidth + (tabWidth - pillWidth) / 2);
  const pillScaleX = useSharedValue(entering ? 0 : 1.0);
  const pillScaleY = useSharedValue(entering ? 0 : 1.0);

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

  // ── Bar & button entrance/exit ──
  const barSquish = useSharedValue(1); // squeezes toward the button when leaving
  const barRise = useSharedValue(entering ? 0 : 1); // rises in after a switch
  const buttonPress = useSharedValue(1);
  const buttonPop = useSharedValue(entering ? 0 : 1);
  const ripple = useSharedValue(0);
  const glow = useSharedValue(0);

  useEffect(() => {
    if (entering) {
      barRise.value = withDelay(ENTRANCE_DELAY - 80, withSpring(1, { damping: 13, stiffness: 150 }));
      pillScaleX.value = withDelay(ENTRANCE_DELAY + 40, withSpring(1, POP_SPRING));
      pillScaleY.value = withDelay(ENTRANCE_DELAY + 40, withSpring(1, POP_SPRING));
      buttonPop.value = withDelay(ENTRANCE_DELAY + 4 * ICON_STAGGER, withSpring(1, POP_SPRING));
      ripple.value = withDelay(
        ENTRANCE_DELAY + 4 * ICON_STAGGER + 120,
        withTiming(1, { duration: 700, easing: Easing.out(Easing.cubic) })
      );
    }
    // A slow, gentle glow so the button invites a tap.
    glow.value = withRepeat(withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.sin) }), -1, true);
  }, []);

  const onSwitch = () => {
    if (leaving || isModeTransitionRunning()) return;
    setLeaving(true);
    lastSwitchAt = Date.now();
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    // Jelly squish of the button, ripple, and the bar squeezing toward the button.
    buttonPress.value = withSequence(
      withTiming(0.78, { duration: 90 }),
      withSpring(1.18, POP_SPRING),
      withSpring(1, BUBBLE_SPRING)
    );
    ripple.value = 0;
    ripple.value = withTiming(1, { duration: 650, easing: Easing.out(Easing.cubic) });
    barSquish.value = withDelay(140, withTiming(0, { duration: 320, easing: Easing.in(Easing.cubic) }));

    // Open the portal from the button's centre once the icons have dropped in.
    const open = (x: number, y: number, size: number) =>
      setTimeout(() => runModeTransition({ target, x, y, size }), 230);
    if (buttonRef.current?.measureInWindow) {
      buttonRef.current.measureInWindow((x: number, y: number, w: number, h: number) => open(x + w / 2, y + h / 2, w));
    } else {
      open(screenWidth - rem(3), 0, barHeight);
    }
  };

  const barStyle = useAnimatedStyle(() => ({
    width: barWidth,
    opacity:
      interpolate(barRise.value, [0, 0.3], [0, 1], "clamp") * interpolate(barSquish.value, [0, 0.25], [0, 1], "clamp"),
    transform: [
      // Squeeze sideways toward the button on the right…
      { translateX: interpolate(barSquish.value, [0, 1], [barWidth * 0.5, 0]) },
      { scaleX: interpolate(barSquish.value, [0, 1], [0.05, 1]) },
      // …or rise up with a little overshoot after a switch.
      { translateY: interpolate(barRise.value, [0, 1], [riseOffset, 0]) },
      { scale: interpolate(barRise.value, [0, 1], [0.85, 1]) },
    ],
  }));

  const buttonStyle = useAnimatedStyle(() => ({
    left: barWidth + gap,
    width: barHeight,
    transform: [
      { scale: buttonPress.value * interpolate(buttonPop.value, [0, 1], [0.2, 1]) },
      { rotate: `${interpolate(buttonPop.value, [0, 1], [-120, 0])}deg` },
    ],
    opacity: interpolate(buttonPop.value, [0, 0.3], [0, 1], "clamp"),
    shadowOpacity: interpolate(glow.value, [0, 1], [0.2, 0.45]),
    shadowRadius: interpolate(glow.value, [0, 1], [8, 16]),
  }));

  const rippleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(ripple.value, [0, 0.1, 1], [0, 0.55, 0]),
    transform: [{ scale: interpolate(ripple.value, [0, 1], [1, 2.3]) }],
  }));
  const ripple2Style = useAnimatedStyle(() => ({
    opacity: interpolate(ripple.value, [0.2, 0.35, 1], [0, 0.4, 0], "clamp"),
    transform: [{ scale: interpolate(ripple.value, [0.2, 1], [1, 1.8], "clamp") }],
  }));

  return (
    <View
      pointerEvents="box-none"
      style={[styles.group, { bottom: bottomMargin, width: groupWidth, height: barHeight }]}
    >
      {/* Tab bar */}
      <Animated.View style={[styles.container, { left: 0 }, barStyle]} pointerEvents={leaving ? "none" : "auto"}>
        <View style={styles.row}>
          <Animated.View style={[styles.slidingPill, animatedPillStyle]} />
          {state.routes.map((route: any, index: number) => {
            const { options } = descriptors[route.key];
            const isFocused = state.index === index;

            const onPress = () => {
              const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
              if (!isFocused && !event.defaultPrevented) navigateToTab(route.key);
            };
            const onLongPress = () => emitter.emit({ type: "tabLongPress", target: route.key });

            return (
              <AnimatedTabItem
                key={route.key}
                route={route}
                index={index}
                isFocused={isFocused}
                options={options}
                entering={entering}
                leaving={leaving}
                onPress={onPress}
                onLongPress={onLongPress}
              />
            );
          })}
        </View>
      </Animated.View>

      {/* Ripples behind the switch button */}
      <Animated.View
        pointerEvents="none"
        style={[styles.ripple, { left: barWidth + gap, width: barHeight }, rippleStyle]}
      />
      <Animated.View
        pointerEvents="none"
        style={[styles.ripple, { left: barWidth + gap, width: barHeight }, ripple2Style]}
      />

      {/* Floating switch button */}
      <Animated.View ref={buttonRef} collapsable={false} style={[styles.container, styles.switchButton, buttonStyle]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={SWITCH_BUTTON[mode].label}
          disabled={leaving}
          onPress={onSwitch}
          onPressIn={() => {
            if (!leaving) buttonPress.value = withTiming(0.9, { duration: 80 });
          }}
          onPressOut={() => {
            if (!leaving) buttonPress.value = withSpring(1, BUBBLE_WOBBLE);
          }}
          style={styles.switchPressable}
        >
          <Ionicons name={SWITCH_BUTTON[mode].icon} size={rem(1.45)} color={COLORS.white} />
        </Pressable>
      </Animated.View>
    </View>
  );
});

export default CustomTabBar;
