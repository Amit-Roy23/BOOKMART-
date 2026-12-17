import { Ionicons } from "@expo/vector-icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import React, { useState } from "react";
import { Alert, KeyboardAvoidingView, Modal, Platform, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { SELLER_KEYS, sellerApi, type PickupInput, type PickupLocation } from "@/api/seller";
import { EMPTY_PICKUP, PickupFields, validatePickup } from "@/components/seller/SellerForms";
import { CheckRow, Footer, Note, Pill, PrimaryButton, Section, confirm, s } from "@/components/seller/SellerUI";
import { ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { COLORS } from "@/constants/colors";
import { apiErrorMessage, apiFieldErrors } from "@/utils/format";

const toInput = (p: PickupLocation): PickupInput => {
  const { id: _id, ...rest } = p;
  return rest;
};

export default function PickupLocationsScreen() {
  const queryClient = useQueryClient();
  const q = useQuery({ queryKey: SELLER_KEYS.pickups, queryFn: sellerApi.pickups });
  const [editing, setEditing] = useState<{ id: number | null; value: PickupInput } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: SELLER_KEYS.pickups });
    queryClient.invalidateQueries({ queryKey: SELLER_KEYS.me });
  };
  const save = useMutation({
    mutationFn: (e: { id: number | null; value: PickupInput }) =>
      e.id ? sellerApi.updatePickup(e.id, e.value) : sellerApi.createPickup(e.value),
    onSuccess: () => {
      invalidate();
      setEditing(null);
    },
    onError: (err) => {
      const fe = apiFieldErrors(err);
      if (Object.keys(fe).some((k) => k !== "message")) setErrors(fe);
      else Alert.alert("Couldn't save", apiErrorMessage(err));
    },
  });
  const makeDefault = useMutation({
    mutationFn: (id: number) => sellerApi.updatePickup(id, { is_default: true }),
    onSuccess: invalidate,
    onError: (err) => Alert.alert("Couldn't update", apiErrorMessage(err)),
  });
  const remove = useMutation({
    mutationFn: (id: number) => sellerApi.deletePickup(id),
    onSuccess: invalidate,
    onError: (err) => Alert.alert("Couldn't delete", apiErrorMessage(err)),
  });

  if (q.isLoading) return <LoadingView />;
  if (q.isError || !q.data)
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Pickup locations" backButton />
        <ErrorView message={apiErrorMessage(q.error)} onRetry={() => q.refetch()} />
      </SafeAreaView>
    );

  const submit = () => {
    if (!editing) return;
    const e = validatePickup(editing.value);
    setErrors(e);
    if (!Object.keys(e).length) save.mutate(editing);
  };

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Pickup locations" backButton />
      <ScrollView contentContainerStyle={s.content}>
        <Text style={s.hint}>
          Couriers collect orders from these addresses. Each offer ships from one location; the default is preselected
          when you add books.
        </Text>
        {q.data.map((p) => (
          <Section
            key={p.id}
            title={p.label}
            icon="location-outline"
            right={p.is_default ? <Pill text="Default" /> : undefined}
          >
            <Text style={s.body}>
              {p.contact_name} · {p.phone}
            </Text>
            <Text style={s.hint}>
              {[p.line1, p.line2, p.landmark, `${p.city}, ${p.state} ${p.pincode}`].filter(Boolean).join(", ")}
            </Text>
            <View style={[s.row, { flexWrap: "wrap" }]}>
              <PrimaryButton
                title="Edit"
                icon="create-outline"
                variant="outline"
                onPress={() => {
                  setErrors({});
                  setEditing({ id: p.id, value: toInput(p) });
                }}
              />
              {!p.is_default && (
                <PrimaryButton
                  title="Make default"
                  variant="ghost"
                  loading={makeDefault.isPending && makeDefault.variables === p.id}
                  onPress={() => makeDefault.mutate(p.id)}
                />
              )}
              {q.data.length > 1 && (
                <PrimaryButton
                  title="Delete"
                  variant="ghost"
                  danger
                  onPress={async () => {
                    if (await confirm("Delete this location?", p.label, "Delete", true)) remove.mutate(p.id);
                  }}
                />
              )}
            </View>
          </Section>
        ))}
        {q.data.length >= 10 ? (
          <Note kind="info" text="You can save up to 10 pickup locations." />
        ) : (
          <PrimaryButton
            title="Add a pickup location"
            icon="add"
            variant="outline"
            onPress={() => {
              setErrors({});
              setEditing({ id: null, value: { ...EMPTY_PICKUP, label: `Pickup ${q.data.length + 1}` } });
            }}
          />
        )}
      </ScrollView>

      <Modal visible={!!editing} animationType="slide" onRequestClose={() => setEditing(null)}>
        <SafeAreaView style={s.screen}>
          <View style={[s.row, { padding: 16, justifyContent: "space-between" }]}>
            <Text style={s.h1}>{editing?.id ? "Edit location" : "New location"}</Text>
            <TouchableOpacity onPress={() => setEditing(null)} hitSlop={10}>
              <Ionicons name="close" size={24} color={COLORS.text} />
            </TouchableOpacity>
          </View>
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
            <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
              {editing && (
                <>
                  <PickupFields
                    value={editing.value}
                    onChange={(v) => setEditing({ ...editing, value: v })}
                    errors={errors}
                  />
                  {!(editing.id && q.data.find((p) => p.id === editing.id)?.is_default) && (
                    <CheckRow
                      checked={!!editing.value.is_default}
                      onToggle={() =>
                        setEditing({ ...editing, value: { ...editing.value, is_default: !editing.value.is_default } })
                      }
                      title="Use as my default pickup location"
                    />
                  )}
                </>
              )}
            </ScrollView>
            <Footer>
              <PrimaryButton title="Save location" onPress={submit} loading={save.isPending} />
            </Footer>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}
