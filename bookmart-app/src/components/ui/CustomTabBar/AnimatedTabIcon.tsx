import React, { memo, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Path, Rect } from "react-native-svg";

import { COLORS } from "@/constants/colors";

/**
 * Tab icons that act out what they mean when selected: the cart rolls in and a book drops
 * into it, the head drops onto the shoulders, a dot spins out into a plus, the chart bars
 * dance like an equalizer, the receipt prints and gets a tick, and so on.
 *
 * Built for smoothness: every part of an icon is its own static SVG layer, drawn once and
 * always mounted. The animation only moves, scales, rotates and fades those layers, which
 * runs entirely on the UI thread / GPU. Nothing is redrawn or re-rendered while it plays,
 * so it stays smooth even while the new screen is opening.
 *
 * Shapes are drawn on a 24×24 grid; origins below are in that grid too.
 */

const ACTIVE = COLORS.primary;
const INACTIVE = COLORS.textMuted;
const DETAIL = "#FFFFFF";
const STROKE = 1.8;
const DURATION = 1050; // the whole select animation, ms

// ── Timing helpers (run on the UI thread) ─────────────────

/** 0→1 while p goes from a to b. */
const seg = (p: number, a: number, b: number) => {
  "worklet";
  return Math.min(1, Math.max(0, (p - a) / (b - a)));
};
/** Ease out with an overshoot, so parts "pop" into place. */
const backOut = (t: number) => {
  "worklet";
  const c1 = 1.9;
  const c3 = c1 + 1;
  return t <= 0 ? 0 : 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
/** Falls and bounces, like something dropped. */
const bounceOut = (t: number) => {
  "worklet";
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};
const easeOut = (t: number) => {
  "worklet";
  return 1 - Math.pow(1 - t, 3);
};
/** Tiny scales can flicker on some GPUs; keep them just above zero. */
const sc = (s: number) => {
  "worklet";
  return Math.max(0.001, s);
};

// ── Layer: one static part of an icon that only gets transformed ──

type P = SharedValue<number>;
/** Given progress (0..1) and px-per-grid-unit, returns opacity and transforms. */
type Anim = (v: number, k: number) => { opacity?: number; transform?: any[] };

const Layer = ({
  p,
  size,
  origin = [12, 12],
  anim,
  children,
}: {
  p: P;
  size: number;
  origin?: [number, number];
  anim: Anim;
  children: React.ReactNode;
}) => {
  const k = size / 24;
  const style = useAnimatedStyle(() => anim(p.value, k));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        { position: "absolute", left: 0, top: 0, width: size, height: size },
        { transformOrigin: `${(origin[0] / 24) * 100}% ${(origin[1] / 24) * 100}% 0` },
        style,
      ]}
    >
      <Svg width={size} height={size} viewBox="0 0 24 24">
        {children}
      </Svg>
    </Animated.View>
  );
};

/** Common animations. */
const fadeIn =
  (a: number, b: number): Anim =>
  (v) => {
    "worklet";
    return { opacity: seg(v, a, b) };
  };
const popIn =
  (a: number, b: number): Anim =>
  (v) => {
    "worklet";
    const t = seg(v, a, b);
    return { opacity: t > 0 ? 1 : 0, transform: [{ scale: sc(backOut(t)) }] };
  };
const growY =
  (a: number, b: number): Anim =>
  (v) => {
    "worklet";
    const t = seg(v, a, b);
    return { opacity: t > 0 ? 1 : 0, transform: [{ scaleY: sc(backOut(t)) }] };
  };
const growX =
  (a: number, b: number): Anim =>
  (v) => {
    "worklet";
    const t = seg(v, a, b);
    return { opacity: t > 0 ? 1 : 0, transform: [{ scaleX: sc(backOut(t)) }] };
  };
const dropIn =
  (a: number, b: number, from: number): Anim =>
  (v, k) => {
    "worklet";
    const t = seg(v, a, b);
    return { opacity: t > 0 ? 1 : 0, transform: [{ translateY: from * k * (1 - bounceOut(t)) }] };
  };

const outline = {
  stroke: INACTIVE,
  strokeWidth: STROKE,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  fill: "none",
};
const solid = { fill: ACTIVE, stroke: ACTIVE, strokeWidth: STROKE, strokeLinejoin: "round" as const };

type IconProps = { p: P; size: number };
type IconDef = { Outline: React.FC; Active: React.FC<IconProps> };

// ── Home: house lands, chimney grows, door rises, smoke puffs ──

const HOUSE = "M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z";
const smoke: Anim = (v, k) => {
  "worklet";
  const t = seg(v, 0.5, 1);
  return {
    opacity: t <= 0 ? 0 : 0.9 * (1 - t),
    transform: [{ translateY: -4 * k * easeOut(t) }, { scale: 0.5 + 0.9 * t }],
  };
};
const Home: IconDef = {
  Outline: () => (
    <>
      <Path d={HOUSE} {...outline} />
      <Path d="M10 20.5v-5h4v5" {...outline} />
    </>
  ),
  Active: ({ p, size }) => (
    <>
      <Layer p={p} size={size} origin={[17.2, 9.4]} anim={growY(0.36, 0.52)}>
        <Rect x={15.8} y={5} width={2.8} height={4.4} rx={0.5} fill={ACTIVE} />
      </Layer>
      <Layer p={p} size={size} anim={dropIn(0, 0.38, -7)}>
        <Path d={HOUSE} {...solid} />
      </Layer>
      <Layer p={p} size={size} origin={[12, 20.5]} anim={growY(0.42, 0.66)}>
        <Rect x={10} y={14.2} width={4} height={6.3} rx={0.9} fill={DETAIL} />
      </Layer>
      <Layer p={p} size={size} origin={[17.2, 3.4]} anim={smoke}>
        <Circle cx={17.2} cy={3.4} r={1.2} fill={ACTIVE} />
      </Layer>
    </>
  ),
};

// ── Create: a dot swells, collapses and spins out into a plus ──

const PLUS = "M11.05 7.8h1.9v3.25h3.25v1.9h-3.25v3.25h-1.9v-3.25H7.8v-1.9h3.25z";
const swell: Anim = (v) => {
  "worklet";
  const grow = easeOut(seg(v, 0.18, 0.4));
  const shrink = seg(v, 0.4, 0.56);
  const s = grow * (1 - shrink);
  return { opacity: s > 0.01 ? 1 : 0, transform: [{ scale: sc(s) }] };
};
const spinIn: Anim = (v) => {
  "worklet";
  const t = seg(v, 0.48, 0.92);
  return {
    opacity: t > 0 ? 1 : 0,
    transform: [{ rotate: `${-135 * (1 - easeOut(t))}deg` }, { scale: sc(backOut(t)) }],
  };
};
const Create: IconDef = {
  Outline: () => (
    <>
      <Circle cx={12} cy={12} r={8.6} {...outline} />
      <Path d="M12 8.4v7.2M8.4 12h7.2" {...outline} />
    </>
  ),
  Active: ({ p, size }) => (
    <>
      <Layer p={p} size={size} anim={popIn(0, 0.22)}>
        <Circle cx={12} cy={12} r={9.5} fill={ACTIVE} />
      </Layer>
      <Layer p={p} size={size} anim={swell}>
        <Circle cx={12} cy={12} r={5.2} fill={DETAIL} />
      </Layer>
      <Layer p={p} size={size} anim={spinIn}>
        <Path d={PLUS} fill={DETAIL} />
      </Layer>
    </>
  ),
};

// ── Analytics: the bars dance like an equalizer, then settle ──

const BAR_BOTTOM = 17.4;
const eq =
  (top: number, delay: number): Anim =>
  (v) => {
    "worklet";
    const t = seg(v, 0.2 + delay, 0.9);
    // Shoots up, dips, rises again, settles: a damped wave around the final height
    const wave = t <= 0 ? 0 : 1 - Math.cos(t * Math.PI * 3.2) * Math.pow(1 - t, 1.6);
    const maxScale = 12.6 / (BAR_BOTTOM - top); // never taller than the box
    return { opacity: t > 0 ? 1 : 0, transform: [{ scaleY: sc(Math.min(maxScale, wave)) }] };
  };
const Bar = ({ p, size, x, top, delay }: IconProps & { x: number; top: number; delay: number }) => (
  <Layer p={p} size={size} origin={[x + 1.2, BAR_BOTTOM]} anim={eq(top, delay)}>
    <Rect x={x} y={top} width={2.4} height={BAR_BOTTOM - top} rx={1} fill={DETAIL} />
  </Layer>
);
const Analytics: IconDef = {
  Outline: () => (
    <>
      <Rect x={3.6} y={3.6} width={16.8} height={16.8} rx={4} {...outline} />
      <Path d="M8 16.4v-4M12 16.4V8M16 16.4v-6" {...outline} />
    </>
  ),
  Active: ({ p, size }) => (
    <>
      <Layer p={p} size={size} anim={fadeIn(0, 0.16)}>
        <Rect x={3.6} y={3.6} width={16.8} height={16.8} rx={4} {...solid} />
      </Layer>
      <Bar p={p} size={size} x={6.8} top={12.2} delay={0} />
      <Bar p={p} size={size} x={10.8} top={7.2} delay={0.06} />
      <Bar p={p} size={size} x={14.8} top={10} delay={0.12} />
    </>
  ),
};

// ── Profile: shoulders rise, the head drops on and bounces, a shine appears ──

const rise: Anim = (v, k) => {
  "worklet";
  const t = seg(v, 0.02, 0.3);
  return { opacity: t > 0 ? 1 : 0, transform: [{ translateY: 8 * k * (1 - backOut(t)) }] };
};
const Person: IconDef = {
  Outline: () => (
    <>
      <Circle cx={12} cy={8} r={3.6} {...outline} />
      <Path d="M5 20.2c0-3.7 3.1-6.4 7-6.4s7 2.7 7 6.4" {...outline} />
    </>
  ),
  Active: ({ p, size }) => (
    <>
      <Layer p={p} size={size} anim={rise}>
        <Path d="M5 20.2c0-3.7 3.1-6.4 7-6.4s7 2.7 7 6.4z" {...solid} />
      </Layer>
      <Layer p={p} size={size} anim={dropIn(0.24, 0.72, -13)}>
        <Circle cx={12} cy={8} r={4.3} fill={ACTIVE} />
      </Layer>
      <Layer p={p} size={size} origin={[13.3, 6.8]} anim={popIn(0.72, 0.95)}>
        <Circle cx={13.3} cy={6.8} r={1.1} fill={DETAIL} />
      </Layer>
    </>
  ),
};

// ── Shop: the awning drops down, its scallops pop, the door slides open ──

const doorOpen: Anim = (v) => {
  "worklet";
  const t = easeOut(seg(v, 0.7, 0.95));
  return { opacity: t < 1 ? 1 : 0, transform: [{ scaleX: sc(1 - t) }] };
};
const Shop: IconDef = {
  Outline: () => (
    <>
      <Path d="M4 9.6 5.5 4.6h13L20 9.6" {...outline} />
      <Path d="M5.2 10.4v9.2h13.6v-9.2M10 19.6v-4.4h4v4.4" {...outline} />
    </>
  ),
  Active: ({ p, size }) => (
    <>
      <Layer p={p} size={size} origin={[12, 19.8]} anim={growY(0, 0.24)}>
        <Rect x={5.2} y={10} width={13.6} height={9.8} rx={1.2} fill={ACTIVE} />
      </Layer>
      <Layer p={p} size={size} anim={dropIn(0.12, 0.46, -9)}>
        <Path d="M3.6 10l1.6-5.4h13.6l1.6 5.4z" {...solid} />
      </Layer>
      {[7.2, 12, 16.8].map((cx, i) => (
        <Layer key={cx} p={p} size={size} origin={[cx, 10]} anim={popIn(0.42 + i * 0.08, 0.6 + i * 0.08)}>
          <Circle cx={cx} cy={10} r={1.7} fill={DETAIL} />
        </Layer>
      ))}
      <Layer p={p} size={size} origin={[12, 19.8]} anim={growY(0.55, 0.72)}>
        <Rect x={10.1} y={14.8} width={3.8} height={5} rx={0.6} fill={DETAIL} />
      </Layer>
      {/* A teal panel slides aside to "open" the white doorway */}
      <Layer p={p} size={size} origin={[10.1, 17.3]} anim={doorOpen}>
        <Rect x={10.1} y={14.8} width={3.8} height={5} rx={0.6} fill={ACTIVE} />
      </Layer>
    </>
  ),
};

// ── Cart: rolls in with turning wheels, then a book drops into it ──

const cartDx = (v: number) => {
  "worklet";
  return -11 * (1 - backOut(seg(v, 0, 0.42)));
};
const rollIn: Anim = (v, k) => {
  "worklet";
  return { opacity: v > 0 ? 1 : 0, transform: [{ translateX: cartDx(v) * k }] };
};
// A wheel turns by the distance it rolled (radius 2 → 1 unit = 0.5 rad)
const wheel: Anim = (v, k) => {
  "worklet";
  const dx = cartDx(v);
  return { opacity: v > 0 ? 1 : 0, transform: [{ translateX: dx * k }, { rotate: `${(dx / 2) * 57.3}deg` }] };
};
const Cart: IconDef = {
  Outline: () => (
    <>
      <Path d="M3 4.5h2.2l2.1 10.5h10.4l2-7.5H6.3" {...outline} />
      <Circle cx={9.5} cy={19} r={1.5} {...outline} />
      <Circle cx={16.5} cy={19} r={1.5} {...outline} />
    </>
  ),
  Active: ({ p, size }) => (
    <>
      {/* The book sits behind the basket's front edge */}
      <Layer p={p} size={size} anim={dropIn(0.5, 0.88, -7)}>
        <Rect x={10.6} y={3} width={4.6} height={5.4} rx={0.7} fill={ACTIVE} stroke={DETAIL} strokeWidth={1} />
      </Layer>
      <Layer p={p} size={size} anim={rollIn}>
        <Path d="M3 4.5h2.2l.8 3.2" {...outline} stroke={ACTIVE} />
        <Path d="M6 7.5h14l-2 7.5H7.5z" {...solid} />
      </Layer>
      {[9.5, 16.5].map((cx) => (
        <Layer key={cx} p={p} size={size} origin={[cx, 19]} anim={wheel}>
          <Circle cx={cx} cy={19} r={2} fill={ACTIVE} />
          <Path d={`M${cx - 1.15} 19h2.3`} stroke={DETAIL} strokeWidth={0.9} strokeLinecap="round" />
        </Layer>
      ))}
    </>
  ),
};

// ── Orders: the receipt prints upward, lines write, then a tick is drawn ──

const PAPER = "M6.5 3.5h11v17l-2.2-1.4-1.9 1.4-1.4-1.4-1.4 1.4-1.9-1.4-2.2 1.4z";
const print: Anim = (v) => {
  "worklet";
  const t = easeOut(seg(v, 0, 0.34));
  return { opacity: t > 0 ? 1 : 0, transform: [{ scaleY: sc(t) }] };
};
const tickShow: Anim = (v) => {
  "worklet";
  return { opacity: v >= 0.66 ? 1 : 0 };
};
// A teal cover over the tick shrinks toward the right, so the tick "draws" left to right
const tickWipe: Anim = (v) => {
  "worklet";
  const t = easeOut(seg(v, 0.68, 0.95));
  return { opacity: v >= 0.66 && t < 1 ? 1 : 0, transform: [{ scaleX: sc(1 - t) }] };
};
const Orders: IconDef = {
  Outline: () => (
    <>
      <Path d={PAPER} {...outline} />
      <Path d="M9.2 8h5.6M9.2 11.5h5.6M9.2 15h3.4" {...outline} />
    </>
  ),
  Active: ({ p, size }) => (
    <>
      <Layer p={p} size={size} origin={[12, 20.5]} anim={print}>
        <Path d={PAPER} {...solid} />
      </Layer>
      <Layer p={p} size={size} origin={[9, 8]} anim={growX(0.34, 0.54)}>
        <Rect x={9} y={7.1} width={6} height={1.7} rx={0.85} fill={DETAIL} />
      </Layer>
      <Layer p={p} size={size} origin={[9, 11.3]} anim={growX(0.46, 0.66)}>
        <Rect x={9} y={10.4} width={4.2} height={1.7} rx={0.85} fill={DETAIL} />
      </Layer>
      <Layer p={p} size={size} anim={tickShow}>
        <Path
          d="M9.3 14.6l1.9 1.9 3.6-3.8"
          stroke={DETAIL}
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Layer>
      <Layer p={p} size={size} origin={[15.8, 14.8]} anim={tickWipe}>
        <Rect x={8.2} y={12} width={7.6} height={5.6} fill={ACTIVE} />
      </Layer>
    </>
  ),
};

const ICONS: Record<string, IconDef> = {
  home: Home,
  create: Create,
  analytics: Analytics,
  profile: Person,
  account: Person,
  shop: Shop,
  cart: Cart,
  orders: Orders,
};

export const hasAnimatedIcon = (route: string) => route in ICONS;

const AnimatedTabIcon = memo(({ route, focused, size }: { route: string; focused: boolean; size: number }) => {
  // p: 0 → 1 plays the select animation and stays at 1 while selected.
  // sel: which version shows (1 = solid/animated, 0 = grey outline). Both stay mounted,
  // so selecting a tab only starts an animation: nothing is created at tap time.
  const p = useSharedValue(focused ? 1 : 0);
  const sel = useSharedValue(focused ? 1 : 0);

  useEffect(() => {
    if (focused) {
      p.value = 0;
      sel.value = 1;
      p.value = withTiming(1, { duration: DURATION, easing: Easing.linear });
    } else {
      sel.value = 0; // straight back to the outline
      p.value = 0;
    }
  }, [focused, p, sel]);

  const outlineStyle = useAnimatedStyle(() => ({ opacity: 1 - sel.value }));
  const activeStyle = useAnimatedStyle(() => ({ opacity: sel.value }));

  const { Outline, Active } = ICONS[route] ?? Home;
  return (
    <View style={{ width: size, height: size }} pointerEvents="none">
      <Animated.View style={[StyleSheet.absoluteFill, outlineStyle]}>
        <Svg width={size} height={size} viewBox="0 0 24 24">
          <Outline />
        </Svg>
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, activeStyle]}>
        <Active p={p} size={size} />
      </Animated.View>
    </View>
  );
});

export default AnimatedTabIcon;
