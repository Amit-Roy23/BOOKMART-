import { Ionicons } from "@expo/vector-icons";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import React, { useRef } from "react";
import { Modal, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { COLORS } from "@/constants/colors";
import { FONTS } from "@/constants/fonts";
import { rem } from "@/utils/responsive";

/** ISBNs are printed as EAN-13 barcodes starting 978/979; older books may carry an ISBN-10 as UPC/EAN-8 text. */
function isbnFrom(data: string): string | null {
  const digits = data.replace(/[^0-9Xx]/g, "");
  if (/^97[89]\d{10}$/.test(digits)) return digits;
  if (/^\d{9}[\dXx]$/.test(digits)) return digits.toUpperCase();
  return null;
}

export default function IsbnScanner({
  visible,
  onClose,
  onScanned,
}: {
  visible: boolean;
  onClose: () => void;
  onScanned: (isbn: string) => void;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const insets = useSafeAreaInsets();
  const done = useRef(false);

  const onBarcode = (r: BarcodeScanningResult) => {
    if (done.current) return;
    const isbn = isbnFrom(r.data);
    if (!isbn) return;
    done.current = true;
    onScanned(isbn);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onShow={() => {
        done.current = false;
      }}
      onRequestClose={onClose}
      presentationStyle="fullScreen"
    >
      <View style={st.root}>
        {permission?.granted ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ["ean13", "ean8", "upc_a"] }}
            onBarcodeScanned={visible ? onBarcode : undefined}
          />
        ) : (
          <View style={st.permission}>
            <Ionicons name="barcode-outline" size={rem(3)} color={COLORS.white} />
            <Text style={st.title}>Scan the ISBN barcode</Text>
            <Text style={st.text}>Allow camera access to scan the barcode on the back cover.</Text>
            <TouchableOpacity style={st.btn} onPress={requestPermission}>
              <Text style={st.btnText}>
                {permission && !permission.canAskAgain ? "Enable camera in Settings" : "Allow camera"}
              </Text>
            </TouchableOpacity>
          </View>
        )}
        {permission?.granted && (
          <View pointerEvents="none" style={st.overlay}>
            <View style={st.frame} />
            <Text style={st.text}>Point at the barcode on the back cover (978… / 979…)</Text>
          </View>
        )}
        <TouchableOpacity onPress={onClose} style={[st.close, { top: insets.top + 12 }]} hitSlop={10}>
          <Ionicons name="close" size={26} color={COLORS.white} />
        </TouchableOpacity>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  permission: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, gap: 12 },
  overlay: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: 18 },
  frame: { width: "78%", height: rem(8), borderRadius: 16, borderWidth: 3, borderColor: COLORS.white },
  title: { fontFamily: FONTS.montserrat.bold, fontSize: rem(1.15), color: COLORS.white },
  text: {
    fontFamily: FONTS.manrope.semibold,
    fontSize: rem(0.85),
    color: COLORS.white,
    textAlign: "center",
    paddingHorizontal: 24,
  },
  btn: { marginTop: 8, backgroundColor: COLORS.primary, paddingHorizontal: 22, paddingVertical: 12, borderRadius: 999 },
  btnText: { fontFamily: FONTS.montserrat.bold, color: COLORS.white },
  close: {
    position: "absolute",
    left: 16,
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: "#00000088",
    alignItems: "center",
    justifyContent: "center",
  },
});
