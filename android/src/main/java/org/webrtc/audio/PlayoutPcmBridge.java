package org.webrtc.audio;

import java.nio.ByteBuffer;

/** Receives decoded 16-bit WebRTC playout frames before Android renders them. */
public final class PlayoutPcmBridge {
  public interface Listener {
    void onPcm(byte[] pcm16, int sampleRate, int channels);
  }

  private static volatile Listener listener;
  private static volatile boolean unityOwnsPlayout;

  private PlayoutPcmBridge() {}

  public static void setListener(Listener value) {
    listener = value;
  }

  public static void setUnityOwnsPlayout(boolean value) {
    unityOwnsPlayout = value;
  }

  public static boolean onPcm(ByteBuffer source, int size, int sampleRate, int channels) {
    Listener target = listener;
    if (!unityOwnsPlayout || target == null || size <= 0) return false;

    ByteBuffer copy = source.duplicate();
    copy.position(0);
    copy.limit(Math.min(size, copy.capacity()));
    byte[] pcm = new byte[copy.remaining()];
    copy.get(pcm);
    target.onPcm(pcm, sampleRate, channels);
    return true;
  }
}
