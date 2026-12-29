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
 * Tab icons that act out what they mean when selected: the cart rolls in and a book drops
 * into it, the person's head drops onto the shoulders, the plus morphs out of a dot, the
 * chart bars dance like an equalizer, the receipt prints and gets a tick, and so on.
 *
 * Unselected icons are plain grey outlines. Selecting one turns it solid teal and plays its
 * story once (~1 s); leaving it switches straight back to the outline.
 *
 * Only plain SVG attributes are animated (path data, sizes, positions, opacity), so it
 * runs the same on Android, iOS and web. Drawn on a 24×24 grid.
 */

const AG = Animated.createAnimatedComponent(G);
const ARect = Animated.createAnimatedComponent(Rect);
const ACircle = Animated.createAnimatedComponent(Circle);
const APath = Animated.createAnimatedComponent(Path);

const ACTIVE = COLORS.primary;
const INACTIVE = COLORS.textMuted;
const DETAIL = "#FFFFFF";
const STROKE = 1.8;
const DURATION = 1050; // the whole select story, ms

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

// ── Building blocks ───────────────────────────────────────

type P = SharedValue<number>;

/** Children fade in over [a, b]. */
const Fade = ({ p, a, b, children }: { p: P; a: number; b: number; children: React.ReactNode }) => {
  const props = useAnimatedProps(() => ({ opacity: seg(p.value, a, b) }));
  return <AG animatedProps={props}>{children}</AG>;
};

/** A path whose shape is worked out from the progress on every frame. */
const MovingPath = ({ p, d, ...rest }: { p: P; d: (p: number) => string } & Record<string, any>) => {
  const props = useAnimatedProps(() => ({ d: d(p.value) }));
  return <APath animatedProps={props} {...rest} />;
};

/** A white bar that grows from its bottom or left edge over [a, b], with an overshoot. */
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
}: {
  p: P;
  a: number;
  b: number;
  x: number;
  y: number;
  w: number;
  h: number;
  from: "bottom" | "left";
  fill?: string;
}) => {
  const props = useAnimatedProps(() => {
    const t = backOut(seg(p.value, a, b));
    const show = t > 0 ? 1 : 0;
    return from === "bottom"
      ? { x, width: w, height: h * t, y: y + h - h * t, opacity: show }
      : { x, width: w * t, y, height: h, opacity: show };
  });
  return <ARect animatedProps={props} rx={0.9} fill={fill} />;
};

/** A circle that pops from nothing to full size over [a, b]. */
const PopCircle = ({
  p,
  a,
  b,
  cx,
  cy,
  r,
  fill = DETAIL,
}: {
  p: P;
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

const outline = {
  stroke: INACTIVE,
  strokeWidth: STROKE,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  fill: "none",
};
const solid = { fill: ACTIVE, stroke: ACTIVE, strokeWidth: STROKE, strokeLinejoin: "round" as const };
const whiteLine = {
  stroke: DETAIL,
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  fill: "none",
};

type IconDef = { Outline: React.FC; Active: React.FC<{ p: P }> };

// ── Home: house lands, door rises, chimney puffs smoke ────

const HOUSE = "M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z";
const Smoke = ({ p }: { p: P }) => {
  const props = useAnimatedProps(() => {
    const t = seg(p.value, 0.5, 1);
    return { cy: 4.6 - 4 * easeOut(t), r: 0.6 + 1.1 * t, opacity: t <= 0 ? 0 : 0.9 * (1 - t) };
  });
  return <ACircle animatedProps={props} cx={17.2} fill={ACTIVE} />;
};
const Home: IconDef = {
  Outline: () => (
    <>
      <Path d={HOUSE} {...outline} />
      <Path d="M10 20.5v-5h4v5" {...outline} />
    </>
  ),
  Active: ({ p }) => (
    <>
      {/* The house drops onto the ground with a little bounce */}
      <MovingPath
        p={p}
        d={(v: number) => {
          "worklet";
          const dy = -7 * (1 - bounceOut(seg(v, 0, 0.38)));
          return `M4 ${10.5 + dy} 12 ${4 + dy}l8 6.5V${19 + dy}a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 ${19 + dy}z`;
        }}
        {...solid}
      />
      {/* Chimney grows, door rises, a puff of smoke drifts up */}
      <GrowRect p={p} a={0.36} b={0.52} x={15.8} y={5} w={2.8} h={3.6} from="bottom" fill={ACTIVE} />
      <GrowRect p={p} a={0.42} b={0.66} x={10} y={14.2} w={4} h={6.3} from="bottom" />
      <Smoke p={p} />
    </>
  ),
};

// ── Create: a dot swells, collapses and spins out into a plus ──

/** A plus shape (12 corners) rotated by `deg` and scaled by `s` around the centre. */
const plusPath = (deg: number, s: number) => {
  "worklet";
  const a = 4.2 * s; // arm half-length
  const w = 0.95 * s; // arm half-thickness
  const pts = [
    [-w, -a],
    [w, -a],
    [w, -w],
    [a, -w],
    [a, w],
    [w, w],
    [w, a],
    [-w, a],
    [-w, w],
    [-a, w],
    [-a, -w],
    [-w, -w],
  ];
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const sn = Math.sin(r);
  let d = "";
  for (let i = 0; i < pts.length; i++) {
    const x = 12 + pts[i][0] * c - pts[i][1] * sn;
    const y = 12 + pts[i][0] * sn + pts[i][1] * c;
    d += (i === 0 ? "M" : "L") + x.toFixed(2) + " " + y.toFixed(2);
  }
  return d + "Z";
};
const SwellDot = ({ p }: { p: P }) => {
  const props = useAnimatedProps(() => {
    const grow = easeOut(seg(p.value, 0.18, 0.4));
    const shrink = seg(p.value, 0.4, 0.56);
    return { r: Math.max(0, 5.2 * grow * (1 - shrink)) };
  });
  return <ACircle animatedProps={props} cx={12} cy={12} fill={DETAIL} />;
};
const Create: IconDef = {
  Outline: () => (
    <>
      <Path d="M12 3.4a8.6 8.6 0 1 1 0 17.2 8.6 8.6 0 0 1 0-17.2z" {...outline} />
      <Path d="M12 8.4v7.2M8.4 12h7.2" {...outline} />
    </>
  ),
  Active: ({ p }) => (
    <>
      <PopCircle p={p} a={0} b={0.22} cx={12} cy={12} r={9.5} fill={ACTIVE} />
      <SwellDot p={p} />
      <MovingPath
        p={p}
        d={(v: number) => {
          "worklet";
          const t = seg(v, 0.48, 0.92);
          return plusPath(-135 * (1 - easeOut(t)), backOut(t));
        }}
        fill={DETAIL}
      />
    </>
  ),
};

// ── Analytics: the bars dance like an equalizer, then settle ──

const EqBar = ({ p, x, top, delay }: { p: P; x: number; top: number; delay: number }) => {
  const bottom = 17.4;
  const full = bottom - top;
  const props = useAnimatedProps(() => {
    const t = seg(p.value, 0.2 + delay, 0.9);
    // Shoots up, dips, rises again, settles: a damped wave on top of the final height
    const wave = t <= 0 ? 0 : 1 - Math.cos(t * Math.PI * 3.2) * Math.pow(1 - t, 1.6);
    const h = Math.max(0, Math.min(13, full * wave));
    return { y: bottom - h, height: h, opacity: t > 0 ? 1 : 0 };
  });
  return <ARect animatedProps={props} x={x} width={2.4} rx={1} fill={DETAIL} />;
};
const Analytics: IconDef = {
  Outline: () => (
    <>
      <Rect x={3.6} y={3.6} width={16.8} height={16.8} rx={4} {...outline} />
      <Path d="M8 16.4v-4M12 16.4V8M16 16.4v-6" {...outline} />
    </>
  ),
  Active: ({ p }) => (
    <>
      <Fade p={p} a={0} b={0.16}>
        <Rect x={3.6} y={3.6} width={16.8} height={16.8} rx={4} {...solid} />
      </Fade>
      <EqBar p={p} x={6.8} top={12.2} delay={0} />
      <EqBar p={p} x={10.8} top={7.2} delay={0.06} />
      <EqBar p={p} x={14.8} top={10} delay={0.12} />
    </>
  ),
};

// ── Profile: shoulders rise, the head drops on and bounces, a wink of light ──

const Person: IconDef = {
  Outline: () => (
    <>
      <Circle cx={12} cy={8} r={3.6} {...outline} />
      <Path d="M5 20.2c0-3.7 3.1-6.4 7-6.4s7 2.7 7 6.4" {...outline} />
    </>
  ),
  Active: ({ p }) => {
    const head = useAnimatedProps(() => {
      const t = seg(p.value, 0.24, 0.72);
      return { cy: -5 + 13 * bounceOut(t), opacity: t > 0 ? 1 : 0 };
    });
    const shine = useAnimatedProps(() => {
      const t = seg(p.value, 0.72, 0.95);
      return { r: 1.1 * backOut(t), cy: -5 + 13 * bounceOut(seg(p.value, 0.24, 0.72)) - 1.2 };
    });
    return (
      <>
        <MovingPath
          p={p}
          d={(v: number) => {
            "worklet";
            const dy = 8 * (1 - backOut(seg(v, 0.02, 0.3)));
            return `M5 ${20.2 + dy}c0-3.7 3.1-6.4 7-6.4s7 2.7 7 6.4z`;
          }}
          {...solid}
        />
        <ACircle animatedProps={head} cx={12} r={4.3} fill={ACTIVE} />
        <ACircle animatedProps={shine} cx={13.3} fill={DETAIL} />
      </>
    );
  },
};

// ── Shop: the awning drops down, its scallops pop, the door slides open ──

const Shop: IconDef = {
  Outline: () => (
    <>
      <Path d="M4 9.6 5.5 4.6h13L20 9.6" {...outline} />
      <Path d="M5.2 10.4v9.2h13.6v-9.2M10 19.6v-4.4h4v4.4" {...outline} />
    </>
  ),
  Active: ({ p }) => {
    const door = useAnimatedProps(() => {
      // A teal panel slides aside to "open" the white doorway
      const t = easeOut(seg(p.value, 0.7, 0.95));
      return { width: Math.max(0, 3.8 * (1 - t)) };
    });
    return (
      <>
        <GrowRect p={p} a={0} b={0.24} x={5.2} y={10} w={13.6} h={9.8} from="bottom" fill={ACTIVE} />
        <MovingPath
          p={p}
          d={(v: number) => {
            "worklet";
            const dy = -9 * (1 - bounceOut(seg(v, 0.12, 0.46)));
            return `M3.6 ${10 + dy}l1.6-5.4h13.6l1.6 5.4z`;
          }}
          {...solid}
        />
        <PopCircle p={p} a={0.42} b={0.6} cx={7.2} cy={10} r={1.7} />
        <PopCircle p={p} a={0.5} b={0.68} cx={12} cy={10} r={1.7} />
        <PopCircle p={p} a={0.58} b={0.76} cx={16.8} cy={10} r={1.7} />
        <GrowRect p={p} a={0.55} b={0.72} x={10.1} y={14.8} w={3.8} h={5} from="bottom" />
        <ARect animatedProps={door} x={10.1} y={14.8} height={5} rx={0.6} fill={ACTIVE} />
      </>
    );
  },
};

// ── Cart: rolls in with spinning wheels, then a book drops into it ──

const cartDx = (v: number) => {
  "worklet";
  return -11 * (1 - backOut(seg(v, 0, 0.42)));
};
const Wheel = ({ p, cx }: { p: P; cx: number }) => {
  const wheel = useAnimatedProps(() => ({ cx: cx + cartDx(p.value) }));
  const spoke = useAnimatedProps(() => {
    // Spoke angle follows the distance rolled, so the wheel really turns
    const x = cx + cartDx(p.value);
    const ang = (cartDx(p.value) / 1.9) * 1.0;
    const l = 1.15;
    return {
      d: `M${x - l * Math.cos(ang)} ${19 - l * Math.sin(ang)}L${x + l * Math.cos(ang)} ${19 + l * Math.sin(ang)}`,
    };
  });
  return (
    <>
      <ACircle animatedProps={wheel} cy={19} r={2} fill={ACTIVE} />
      <APath animatedProps={spoke} stroke={DETAIL} strokeWidth={0.9} strokeLinecap="round" />
    </>
  );
};
const Cart: IconDef = {
  Outline: () => (
    <>
      <Path d="M3 4.5h2.2l2.1 10.5h10.4l2-7.5H6.3" {...outline} />
      <Circle cx={9.5} cy={19} r={1.5} {...outline} />
      <Circle cx={16.5} cy={19} r={1.5} {...outline} />
    </>
  ),
  Active: ({ p }) => {
    const book = useAnimatedProps(() => {
      const t = seg(p.value, 0.5, 0.88);
      return { y: -4 + 7 * bounceOut(t), opacity: t > 0 ? 1 : 0 };
    });
    return (
      <>
        {/* The book sits behind the basket's front edge */}
        <ARect
          animatedProps={book}
          x={10.6}
          width={4.6}
          height={5.4}
          rx={0.7}
          fill={ACTIVE}
          stroke={DETAIL}
          strokeWidth={1}
        />
        <MovingPath
          p={p}
          d={(v: number) => {
            "worklet";
            const dx = cartDx(v);
            return `M${3 + dx} 4.5h2.2l.8 3.2`;
          }}
          {...outline}
          stroke={ACTIVE}
        />
        <MovingPath
          p={p}
          d={(v: number) => {
            "worklet";
            const dx = cartDx(v);
            return `M${6 + dx} 7.5h14l-2 7.5h-10.5z`;
          }}
          {...solid}
        />
        <Wheel p={p} cx={9.5} />
        <Wheel p={p} cx={16.5} />
      </>
    );
  },
};

// ── Orders: the receipt prints upward, lines write, then a tick is drawn ──

const Tick = ({ p }: { p: P }) => {
  const LEN = 9; // a little longer than the tick itself (~7.9)
  const props = useAnimatedProps(() => ({ strokeDashoffset: LEN * (1 - easeOut(seg(p.value, 0.68, 0.95))) }));
  return <APath animatedProps={props} d="M9.3 14.6l1.9 1.9 3.6-3.8" {...whiteLine} strokeDasharray={[LEN, LEN]} />;
};
const Orders: IconDef = {
  Outline: () => (
    <>
      <Path d="M6.5 3.5h11v17l-2.2-1.4-1.9 1.4-1.4-1.4-1.4 1.4-1.9-1.4-2.2 1.4z" {...outline} />
      <Path d="M9.2 8h5.6M9.2 11.5h5.6M9.2 15h3.4" {...outline} />
    </>
  ),
  Active: ({ p }) => (
    <>
      <MovingPath
        p={p}
        d={(v: number) => {
          "worklet";
          const t = easeOut(seg(v, 0, 0.34));
          const dy = 9 * (1 - t);
          return `M6.5 ${3.5 + dy}h11v${17 - dy}l-2.2-1.4-1.9 1.4-1.4-1.4-1.4 1.4-1.9-1.4-2.2 1.4z`;
        }}
        {...solid}
      />
      <GrowRect p={p} a={0.34} b={0.54} x={9} y={7.1} w={6} h={1.7} from="left" />
      <GrowRect p={p} a={0.46} b={0.66} x={9} y={10.4} w={4.2} h={1.7} from="left" />
      <Tick p={p} />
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
  // 0 → 1 plays the select story; it stays at 1 while the tab is selected
  const p = useSharedValue(focused ? 1 : 0);

  useEffect(() => {
    if (focused) {
      p.value = 0;
      p.value = withTiming(1, { duration: DURATION, easing: Easing.linear });
    } else {
      p.value = 0; // straight back to the outline
    }
  }, [focused, p]);

  const { Outline, Active } = ICONS[route] ?? Home;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {focused ? <Active p={p} /> : <Outline />}
    </Svg>
  );
});

export default AnimatedTabIcon;
