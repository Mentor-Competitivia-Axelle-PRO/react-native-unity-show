package com.azesmwayreactnativeunity;

import com.reactnativeunityshow.UnityShowEventBus;

/** Receives events from the existing Unity export's legacy Android callback. */
public final class ReactNativeUnityViewManager {
  private ReactNativeUnityViewManager() {}

  public static void sendMessageToMobileApp(String json) {
    UnityShowEventBus.emitMessage("isidore.event", json);
  }
}
