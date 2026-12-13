import React from "react";
import { Tabs } from "expo-router";
import CustomTabBar from "@/components/ui/CustomTabBar/CustomTabBar";

export default function StoreTabsLayout() {
  return (
    <Tabs tabBar={(props) => <CustomTabBar {...props} />} screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="shop" />
      <Tabs.Screen name="cart" />
      <Tabs.Screen name="orders" />
      <Tabs.Screen name="account" />
    </Tabs>
  );
}
