import AsyncStorage from "@react-native-async-storage/async-storage";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import * as SecureStore from "expo-secure-store";
import React, { useState } from "react";
import { Alert, ScrollView, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { api } from "@/api/clients";
import { Field, Footer, FormScreen, Note, PrimaryButton, Section, s } from "@/components/seller/SellerUI";
import { ErrorView, LoadingView } from "@/components/store/StoreUI";
import Header from "@/components/ui/Header";
import { apiErrorMessage, apiFieldErrors } from "@/utils/format";

interface DeletionCheck {
  can_delete: boolean;
  blockers: string[];
  needs_password: boolean;
  is_seller: boolean;
}

/** Permanently deletes the account (required by Google Play; the website has the same option). */
export default function DeleteAccountScreen() {
  const queryClient = useQueryClient();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const check = useQuery({
    queryKey: ["account", "deletion-check"],
    queryFn: async () => (await api.get<DeletionCheck>("/api/v1/auth/delete-account/")).data,
  });

  const remove = useMutation({
    mutationFn: async () =>
      (await api.post<{ detail: string }>("/api/v1/auth/delete-account/", { confirm: confirm.trim(), password })).data,
    onSuccess: async (r) => {
      await SecureStore.deleteItemAsync("accessToken");
      await SecureStore.deleteItemAsync("refreshToken");
      await AsyncStorage.removeItem("@bookmart:is_logged_in");
      queryClient.clear();
      Alert.alert("Account deleted", r.detail);
      router.replace("/(auth)/login");
    },
    onError: (err) => {
      const fe = apiFieldErrors(err);
      setErrors(fe);
      if (!fe.password && !fe.confirm) Alert.alert("Couldn't delete the account", apiErrorMessage(err));
    },
  });

  if (check.isLoading) return <LoadingView />;
  if (check.isError || !check.data)
    return (
      <SafeAreaView style={s.screen}>
        <Header title="Delete account" backButton />
        <ErrorView message={apiErrorMessage(check.error)} onRetry={() => check.refetch()} />
      </SafeAreaView>
    );
  const c = check.data;

  const submit = () => {
    const e: Record<string, string> = {};
    if (c.needs_password && !password) e.password = "Enter your password.";
    if (confirm.trim().toUpperCase() !== "DELETE") e.confirm = "Type DELETE to confirm.";
    setErrors(e);
    if (Object.keys(e).length) return;
    Alert.alert("Delete your account?", "This can't be undone.", [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => remove.mutate() },
    ]);
  };

  return (
    <SafeAreaView edges={["top"]} style={s.screen}>
      <Header title="Delete account" backButton />
      <FormScreen>
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          <Section title="What happens" icon="trash-outline">
            <Text style={s.body}>
              We permanently delete your profile and photo, your listings and their photos, saved books, cart, book
              requests, reviews and notifications
              {c.is_seller ? ", and close your Bookmart Store with all its offers, payout details and documents" : ""}.
            </Text>
            <Text style={s.hint}>
              Records of store orders are kept without your account for up to 8 years because tax law requires it.
            </Text>
            <PrimaryButton
              title="Read the privacy policy"
              variant="ghost"
              onPress={() => router.push("/(screens)/PrivacyPolicy")}
            />
          </Section>

          {!c.can_delete ? (
            <Note kind="warn" title="Finish these first">
              {c.blockers.map((b) => (
                <Text key={b} style={s.body}>
                  • {b}
                </Text>
              ))}
            </Note>
          ) : (
            <Section title="Confirm" icon="shield-outline">
              {c.needs_password && (
                <Field
                  label="Password"
                  required
                  value={password}
                  onChangeText={setPassword}
                  secure
                  autoCapitalize="none"
                  error={errors.password}
                />
              )}
              <Field
                label="Type DELETE to confirm"
                required
                value={confirm}
                onChangeText={setConfirm}
                autoCapitalize="characters"
                error={errors.confirm}
              />
            </Section>
          )}
        </ScrollView>
        {c.can_delete && (
          <Footer>
            <PrimaryButton title="Delete my account" danger onPress={submit} loading={remove.isPending} />
          </Footer>
        )}
      </FormScreen>
    </SafeAreaView>
  );
}
