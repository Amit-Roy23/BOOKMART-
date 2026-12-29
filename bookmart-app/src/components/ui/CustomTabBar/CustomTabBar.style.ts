import { COLORS } from "@/constants/colors";
import { rem } from "@/utils/responsive";
import { StyleSheet } from "react-native";

export const styles = StyleSheet.create({
  // Bar + switch button, centered together above the bottom edge.
  group: {
    position: "absolute",
    alignSelf: "center",
  },
  container: {
    position: "absolute",
    top: 0,
    height: "100%",
    backgroundColor: COLORS.white,
    borderRadius: rem(1.8),
    overflow: "hidden",

    // Soft floating shadow
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.08,
    shadowRadius: 14,
    elevation: 8,
    borderWidth: 1,
    borderColor: "rgba(0, 128, 128, 0.08)",
  },
  row: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
  },
  switchButton: {
    backgroundColor: COLORS.primary,
    borderColor: "rgba(255, 255, 255, 0.35)",
    shadowColor: COLORS.primary,
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 10,
  },
  switchPressable: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    width: rem(3.6) - 2,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 3,
  },
  ripple: {
    position: "absolute",
    top: 0,
    height: "100%",
    borderRadius: rem(1.8),
    borderWidth: 2,
    borderColor: COLORS.primary,
  },
  // Thin ring that ripples out from an icon when its tab gets selected
  ringLayer: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  ring: {
    width: rem(2.7),
    height: rem(2.7),
    borderRadius: rem(1.35),
    borderWidth: 1.5,
    borderColor: COLORS.primary,
  },
  tabItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    zIndex: 2,
  },
  iconWrapper: {
    alignItems: "center",
    justifyContent: "center",
    width: rem(3.0),
    height: rem(2.8),
  },
});
