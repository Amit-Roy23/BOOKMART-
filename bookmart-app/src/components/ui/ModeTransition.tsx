import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { rem } from "@/utils/responsive";
import { switchPlatformMode, type PlatformMode } from "@/utils/platformMode";

/**
 * "Portal" transition between the Marketplace and the Bookmart Store.
 *
 * A circle bursts out of the floating switch button and fills the screen with the
 * other side's colours, name and a burst of little icons. The new side opens under it,
 * then the circle shrinks back into the button to reveal it.
 *
 * <ModeTransitionHost /> lives in the root layout so it survives the navigation.
 */

type Request = { target: PlatformMode; x: number; y: number; size: number };

let startTransition: ((r: Request) => void) | null = null;
let running = false;
let reduceMotion = false;

/** Timings (ms) shared with the tab bar so its entrance lines up with the reveal. */
export const PORTAL = {
  expand: 520,
  switchAt: 640,
  hold: 440,
  collapse: 480,
};
/** How long after the new side opens the circle starts shrinking away. */
export const REVEAL_AFTER_SWITCH = PORTAL.hold - (PORTAL.switchAt - PORTAL.expand);

export function isModeTransitionRunning() {
  return running;
}

/** Run the portal from a point on screen (the switch button's centre). */
export function runModeTransition(request: Request) {
  if (running) return;
  // Respect the phone's "reduce motion" setting: switch straight away.
  if (startTransition && !reduceMotion) startTransition(request);
  else switchPlatformMode(request.target);
}

const LOOK: Record<
  PlatformMode,
  { icon: keyof typeof Ionicons.glyphMap; title: string; subtitle: string; colors: [string, string, string] }
> = {
  B2C: {
    icon: "storefront",
    title: "Bookmart Store",
    subtitle: "Brand-new books · Delivered to you",
    colors: ["#00A3A3", "#008080", "#005F66"],
  },
  C2C: {
    icon: "people",
    title: "Marketplace",
    subtitle: "Buy & sell used books with students",
    colors: ["#1C8AA6", "#0B6E7F", "#084B5C"],
  },
};

// Little icons that fly out from the centre.
const PARTICLES: { icon: keyof typeof Ionicons.glyphMap; angle: number; dist: number; size: number }[] = [
  { icon: "book", angle: -90, dist: 150, size: 22 },
  { icon: "star", angle: -45, dist: 130, size: 16 },
  { icon: "sparkles", angle: 0, dist: 145, size: 20 },
  { icon: "heart", angle: 40, dist: 125, size: 16 },
  { icon: "library", angle: 90, dist: 150, size: 20 },
  { icon: "star", angle: 135, dist: 135, size: 14 },
  { icon: "bookmark", angle: 180, dist: 145, size: 20 },
  { icon: "sparkles", angle: 225, dist: 125, size: 16 },
];

function Particle({
  burst,
  icon,
  angle,
  dist,
  size,
}: {
  burst: SharedValue<number>;
  icon: keyof typeof Ionicons.glyphMap;
  angle: number;
  dist: number;
  size: number;
}) {
  const rad = (angle * Math.PI) / 180;
  const style = useAnimatedStyle(() => {
    const t = burst.value;
    return {
      opacity: interpolate(t, [0, 0.15, 0.7, 1], [0, 1, 0.9, 0]),
      transform: [
        { translateX: Math.cos(rad) * dist * t },
        { translateY: Math.sin(rad) * dist * t },
        { rotate: `${angle + t * 160}deg` },
        { scale: interpolate(t, [0, 0.3, 1], [0.2, 1.15, 0.8]) },
      ],
    };
  });
  return (
    <Animated.View style={[styles.particle, style]}>
      <Ionicons name={icon} size={size} color="rgba(255,255,255,0.85)" />
    </Animated.View>
  );
}

export default function ModeTransitionHost() {
  const { width, height } = useWindowDimensions();
  const [req, setReq] = useState<Request | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  reduceMotion = useReducedMotion();

  const reveal = useSharedValue(0); // 0 = inside the button, 1 = covers the screen
  const content = useSharedValue(0); // centre icon + title
  const burst = useSharedValue(0); // flying particles
  const spin = useSharedValue(0);

  useEffect(() => {
    startTransition = (r) => {
      running = true;
      timers.current.forEach(clearTimeout);
      reveal.value = 0;
      content.value = 0;
      burst.value = 0;
      spin.value = 0;
      setReq(r);

      reveal.value = withTiming(1, { duration: PORTAL.expand, easing: Easing.bezier(0.22, 1, 0.36, 1) });
      content.value = withDelay(260, withSpring(1, { damping: 11, stiffness: 140, mass: 0.8 }));
      spin.value = withDelay(260, withSpring(1, { damping: 8, stiffness: 90 }));
      burst.value = withDelay(360, withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) }));

      const later = (ms: number, fn: () => void) => timers.current.push(setTimeout(fn, ms));
      later(PORTAL.switchAt, () => {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        switchPlatformMode(r.target);
      });
      later(PORTAL.expand + PORTAL.hold, () => {
        content.value = withTiming(0, { duration: 180 });
        reveal.value = withTiming(0, { duration: PORTAL.collapse, easing: Easing.bezier(0.64, 0, 0.78, 0) });
      });
      later(PORTAL.expand + PORTAL.hold + PORTAL.collapse + 40, () => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        setReq(null);
        running = false;
      });
    };
    return () => {
      startTransition = null;
      timers.current.forEach(clearTimeout);
    };
  }, []);

  // Radius big enough to cover the whole screen from the button.
  const x = req?.x ?? width;
  const y = req?.y ?? height;
  const radius = Math.hypot(Math.max(x, width - x), Math.max(y, height - y)) + 8;
  const startScale = (req?.size ?? 56) / (radius * 2);

  const circleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(reveal.value, [0, 1], [startScale, 1]) }],
    opacity: interpolate(reveal.value, [0, 0.04], [0, 1], "clamp"),
  }));
  const badgeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(content.value, [0, 0.4], [0, 1], "clamp"),
    transform: [
      { scale: interpolate(content.value, [0, 1], [0.3, 1]) },
      { rotate: `${interpolate(spin.value, [0, 1], [-200, 0])}deg` },
    ],
  }));
  const haloStyle = useAnimatedStyle(() => ({
    opacity: interpolate(burst.value, [0, 0.2, 1], [0, 0.5, 0]),
    transform: [{ scale: interpolate(burst.value, [0, 1], [0.6, 2.6]) }],
  }));
  const titleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(content.value, [0.3, 1], [0, 1], "clamp"),
    transform: [{ translateY: interpolate(content.value, [0, 1], [24, 0]) }],
  }));
  const subtitleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(content.value, [0.55, 1], [0, 1], "clamp"),
    transform: [{ translateY: interpolate(content.value, [0, 1], [36, 0]) }],
  }));

  if (!req) return null;
  const look = LOOK[req.target];

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="auto" accessibilityViewIsModal>
      <Animated.View
        style={[
          styles.circle,
          { left: x - radius, top: y - radius, width: radius * 2, height: radius * 2, borderRadius: radius },
          circleStyle,
        ]}
      >
        <LinearGradient
          colors={look.colors}
          start={{ x: 1, y: 1 }}
          end={{ x: 0, y: 0 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <View style={styles.center} pointerEvents="none">
        <View style={styles.burstOrigin}>
          <Animated.View style={[styles.halo, haloStyle]} />
          {PARTICLES.map((p, i) => (
            <Particle key={i} burst={burst} {...p} />
          ))}
          <Animated.View style={[styles.badge, badgeStyle]}>
            <Ionicons name={look.icon} size={rem(2.6)} color={COLORS.primary} />
          </Animated.View>
        </View>
        <Animated.Text style={[styles.title, titleStyle]}>{look.title}</Animated.Text>
        <Animated.Text style={[styles.subtitle, subtitleStyle]}>{look.subtitle}</Animated.Text>
      </View>
    </View>
  );
}

const BADGE = rem(5.6);

const styles = StyleSheet.create({
  circle: {
    position: "absolute",
    overflow: "hidden",
  },
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  burstOrigin: {
    width: BADGE,
    height: BADGE,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: rem(1.6),
  },
  halo: {
    position: "absolute",
    width: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    borderWidth: 3,
    borderColor: "rgba(255,255,255,0.8)",
  },
  particle: {
    position: "absolute",
  },
  badge: {
    width: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    backgroundColor: COLORS.white,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 12,
  },
  title: {
    fontFamily: FONTS.montserrat.extraBold,
    fontSize: rem(1.7),
    color: COLORS.white,
    letterSpacing: 0.3,
  },
  subtitle: {
    marginTop: 6,
    fontFamily: FONTS.manrope.semibold,
    fontSize: rem(0.88),
    color: "rgba(255,255,255,0.85)",
    textAlign: "center",
  },
});
