import React, { memo, useEffect } from "react";
import Animated, {
  Easing,
  type SharedValue,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, G, Path, Rect } from "react-native-svg";

import { COLORS } from "@/constants/colors";

/**
 * Tab icons that "come alive" when selected:
 *   1. the grey outline dips out,
 *   2. a solid teal shape appears (the tab bar pops it with a spring),
 *   3. the inner details animate in one after another (door rises, bars grow, plus draws…).
 * Unselected icons are plain grey outlines. Drawn on a 24×24 grid.
 */

const AG = Animated.createAnimatedComponent(G);
const ARect = Animated.createAnimatedComponent(Rect);
const ACircle = Animated.createAnimatedComponent(Circle);

const ACTIVE = COLORS.primary;
const INACTIVE = COLORS.textMuted;
const DETAIL = "#FFFFFF";
const STROKE = 1.8;
const DURATION = 900; // whole select animation, ms

// ── Timing helpers (run on the UI thread) ─────────────────

/** 0→1 while p goes from a to b. */
const seg = (p: number, a: number, b: number) => {
  "worklet";
  return Math.min(1, Math.max(0, (p - a) / (b - a)));
};
/** Ease out with a little overshoot, so details "pop" into place. */
const backOut = (t: number) => {
  "worklet";
  const c1 = 1.9;
  const c3 = c1 + 1;
  return t <= 0 ? 0 : 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

// ── Animated building blocks ──────────────────────────────

/** Children fade in over [a, b] (or out, with `out`). */
const Fade = ({
  p,
  a,
  b,
  out,
  children,
}: {
  p: SharedValue<number>;
  a: number;
  b: number;
  out?: boolean;
  children: React.ReactNode;
}) => {
  const props = useAnimatedProps(() => {
    const t = seg(p.value, a, b);
    return { opacity: out ? 1 - t : t };
  });
  return <AG animatedProps={props}>{children}</AG>;
};

/** A white bar that grows from one side (bottom / left / centre) over [a, b]. */
const GrowRect = ({
  p,
  a,
  b,
  x,
  y,
  w,
  h,
  from,
  fill = DETAIL,
  rx = 0.9,
}: {
  p: SharedValue<number>;
  a: number;
  b: number;
  x: number;
  y: number;
  w: number;
  h: number;
  from: "bottom" | "left" | "centre-v" | "centre-h";
  fill?: string;
  rx?: number;
}) => {
  const props = useAnimatedProps(() => {
    const t = backOut(seg(p.value, a, b));
    if (from === "bottom") return { x, width: w, height: h * t, y: y + h - h * t, opacity: t > 0 ? 1 : 0 };
    if (from === "left") return { x, width: w * t, y, height: h, opacity: t > 0 ? 1 : 0 };
    if (from === "centre-v") return { x, width: w, height: h * t, y: y + (h - h * t) / 2, opacity: t > 0 ? 1 : 0 };
    return { y, height: h, width: w * t, x: x + (w - w * t) / 2, opacity: t > 0 ? 1 : 0 };
  });
  return <ARect animatedProps={props} rx={rx} fill={fill} />;
};

/** A circle that pops from nothing to its size over [a, b]. */
const PopCircle = ({
  p,
  a,
  b,
  cx,
  cy,
  r,
  fill = DETAIL,
}: {
  p: SharedValue<number>;
  a: number;
  b: number;
  cx: number;
  cy: number;
  r: number;
  fill?: string;
}) => {
  const props = useAnimatedProps(() => ({ r: Math.max(0, r * backOut(seg(p.value, a, b))) }));
  return <ACircle animatedProps={props} cx={cx} cy={cy} fill={fill} />;
};

const line = {
  stroke: INACTIVE,
  strokeWidth: STROKE,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  fill: "none",
};
const solid = { fill: ACTIVE, stroke: ACTIVE, strokeWidth: STROKE, strokeLinejoin: "round" as const };

// Outline fades out first, then the solid shape fades in
const OUT: [number, number] = [0, 0.14];
const IN: [number, number] = [0.08, 0.24];

type IconProps = { p: SharedValue<number> };

// ── The icons ─────────────────────────────────────────────

const HOUSE = "M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z";
const Home = ({ p }: IconProps) => (
  <>
    <Fade p={p} a={OUT[0]} b={OUT[1]} out>
      <Path d={HOUSE} {...line} />
      <Path d="M10 20.5v-5h4v5" {...line} />
    </Fade>
    <Fade p={p} a={IN[0]} b={IN[1]}>
      <Path d={HOUSE} {...solid} />
    </Fade>
    {/* The door rises */}
    <GrowRect p={p} a={0.32} b={0.72} x={10} y={14.2} w={4} h={6.3} from="bottom" />
  </>
);

const Create = ({ p }: IconProps) => (
  <>
    <Fade p={p} a={OUT[0]} b={OUT[1]} out>
      <Circle cx={12} cy={12} r={8.6} {...line} />
      <Path d="M12 8.4v7.2M8.4 12h7.2" {...line} />
    </Fade>
    <Fade p={p} a={IN[0]} b={IN[1]}>
      <Circle cx={12} cy={12} r={8.6} {...solid} />
    </Fade>
    {/* The plus draws: down stroke, then across */}
    <GrowRect p={p} a={0.3} b={0.6} x={11.1} y={8} w={1.8} h={8} from="centre-v" />
    <GrowRect p={p} a={0.5} b={0.85} x={8} y={11.1} w={8} h={1.8} from="centre-h" />
  </>
);

const Analytics = ({ p }: IconProps) => (
  <>
    <Fade p={p} a={OUT[0]} b={OUT[1]} out>
      <Rect x={3.6} y={3.6} width={16.8} height={16.8} rx={4} {...line} />
      <Path d="M8 16.4v-4M12 16.4V8M16 16.4v-6" {...line} />
    </Fade>
    <Fade p={p} a={IN[0]} b={IN[1]}>
      <Rect x={3.6} y={3.6} width={16.8} height={16.8} rx={4} {...solid} />
    </Fade>
    {/* Bars grow one after another */}
    <GrowRect p={p} a={0.3} b={0.58} x={6.9} y={12.2} w={2.2} h={5} from="bottom" />
    <GrowRect p={p} a={0.42} b={0.72} x={10.9} y={7.4} w={2.2} h={9.8} from="bottom" />
    <GrowRect p={p} a={0.54} b={0.86} x={14.9} y={10.2} w={2.2} h={7} from="bottom" />
  </>
);

const SHOULDERS = "M5 20.2c0-3.7 3.1-6.4 7-6.4s7 2.7 7 6.4z";
const Person = ({ p }: IconProps) => (
  <>
    <Fade p={p} a={OUT[0]} b={OUT[1]} out>
      <Circle cx={12} cy={8} r={3.6} {...line} />
      <Path d="M5 20.2c0-3.7 3.1-6.4 7-6.4s7 2.7 7 6.4" {...line} />
    </Fade>
    <Fade p={p} a={IN[0]} b={IN[1]}>
      <Path d={SHOULDERS} {...solid} />
    </Fade>
    {/* The head pops in, with a white highlight that follows */}
    <PopCircle p={p} a={0.26} b={0.62} cx={12} cy={8} r={4.3} fill={ACTIVE} />
    <PopCircle p={p} a={0.55} b={0.9} cx={13.3} cy={6.8} r={1.1} />
  </>
);

const AWNING = "M3.6 10 5.2 4.6h13.6L20.4 10z";
const Shop = ({ p }: IconProps) => (
  <>
    <Fade p={p} a={OUT[0]} b={OUT[1]} out>
      <Path d="M4 9.6 5.5 4.6h13L20 9.6" {...line} />
      <Path d="M5.2 10.4v9.2h13.6v-9.2M10 19.6v-4.4h4v4.4" {...line} />
    </Fade>
    <Fade p={p} a={IN[0]} b={IN[1]}>
      <Path d={AWNING} {...solid} />
      <Rect x={5.2} y={10} width={13.6} height={9.8} rx={1.2} {...solid} />
    </Fade>
    {/* Awning scallops pop, then the door rises */}
    <PopCircle p={p} a={0.28} b={0.5} cx={7.2} cy={10} r={1.7} />
    <PopCircle p={p} a={0.36} b={0.58} cx={12} cy={10} r={1.7} />
    <PopCircle p={p} a={0.44} b={0.66} cx={16.8} cy={10} r={1.7} />
    <GrowRect p={p} a={0.55} b={0.9} x={10.1} y={14.8} w={3.8} h={5} from="bottom" />
  </>
);

const Cart = ({ p }: IconProps) => (
  <>
    <Fade p={p} a={OUT[0]} b={OUT[1]} out>
      <Path d="M3 4.5h2.2l2.1 10.5h10.4l2-7.5H6.3" {...line} />
      <Circle cx={9.5} cy={19} r={1.5} {...line} />
      <Circle cx={16.5} cy={19} r={1.5} {...line} />
    </Fade>
    <Fade p={p} a={IN[0]} b={IN[1]}>
      <Path d="M3 4.5h2.2l.8 3.2" {...line} stroke={ACTIVE} />
      <Path d="M6 7.5h14l-2 7.5H7.5z" {...solid} />
    </Fade>
    {/* Wheels pop one after the other, then a line slides across the basket */}
    <PopCircle p={p} a={0.28} b={0.55} cx={9.5} cy={19} r={1.9} fill={ACTIVE} />
    <PopCircle p={p} a={0.38} b={0.65} cx={16.5} cy={19} r={1.9} fill={ACTIVE} />
    <GrowRect p={p} a={0.52} b={0.88} x={8.7} y={10.5} w={8.2} h={1.7} from="left" />
  </>
);

const PAPER = "M6.5 3.5h11v17l-2.2-1.4-1.9 1.4-1.4-1.4-1.4 1.4-1.9-1.4-2.2 1.4z";
const Orders = ({ p }: IconProps) => (
  <>
    <Fade p={p} a={OUT[0]} b={OUT[1]} out>
      <Path d={PAPER} {...line} />
      <Path d="M9.2 8h5.6M9.2 11.5h5.6M9.2 15h3.4" {...line} />
    </Fade>
    <Fade p={p} a={IN[0]} b={IN[1]}>
      <Path d={PAPER} {...solid} />
    </Fade>
    {/* The receipt "writes" itself, line by line */}
    <GrowRect p={p} a={0.3} b={0.55} x={9} y={7.1} w={6} h={1.7} from="left" />
    <GrowRect p={p} a={0.42} b={0.68} x={9} y={10.6} w={6} h={1.7} from="left" />
    <GrowRect p={p} a={0.54} b={0.8} x={9} y={14.1} w={3.8} h={1.7} from="left" />
  </>
);

const ICONS: Record<string, React.FC<IconProps>> = {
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
  // 0 = grey outline, 1 = solid with all details in place
  const p = useSharedValue(focused ? 1 : 0);

  useEffect(() => {
    if (focused) {
      p.value = 0;
      p.value = withTiming(1, { duration: DURATION, easing: Easing.linear });
    } else {
      p.value = withTiming(0, { duration: 160, easing: Easing.out(Easing.quad) });
    }
  }, [focused, p]);

  const Icon = ICONS[route] ?? Home;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Icon p={p} />
    </Svg>
  );
});

export default AnimatedTabIcon;
