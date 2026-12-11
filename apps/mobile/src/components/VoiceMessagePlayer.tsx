import React, { useEffect, useRef } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { fonts } from '../theme/typography';
import { formatDuration } from '../utils/chatVoice';

interface VoiceMessagePlayerProps {
  uri: string;
  durationMs?: number;
  color: string;
  trackColor: string;
}

type StopListener = (playerId: symbol) => void;
const stopListeners = new Set<StopListener>();

/** Asks every other voice player to pause, so only one voice note plays at a time. */
function claimPlayback(playerId: symbol) {
  stopListeners.forEach((listener) => listener(playerId));
}

export const VoiceMessagePlayer: React.FC<VoiceMessagePlayerProps> = ({ uri, durationMs, color, trackColor }) => {
  // The source is loaded on first play only, so a long conversation does not preload every note.
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const loadedUri = useRef<string | null>(null);
  const playerId = useRef(Symbol('voice-player')).current;

  useEffect(() => {
    const listener: StopListener = (id) => {
      if (id !== playerId && player.playing) player.pause();
    };
    stopListeners.add(listener);
    return () => {
      stopListeners.delete(listener);
    };
  }, [player, playerId]);

  useEffect(() => {
    if (status.didJustFinish) {
      player.pause();
      void player.seekTo(0);
    }
  }, [status.didJustFinish, player]);

  const toggle = () => {
    if (status.playing) {
      player.pause();
      return;
    }
    if (loadedUri.current !== uri) {
      player.replace({ uri });
      loadedUri.current = uri;
    }
    claimPlayback(playerId);
    player.play();
  };

  const totalMs = durationMs || (status.duration ? status.duration * 1000 : 0);
  const currentMs = (status.currentTime || 0) * 1000;
  const progress = totalMs > 0 ? Math.min(1, currentMs / totalMs) : 0;
  const shownMs = status.playing || currentMs > 0 ? currentMs : totalMs;

  return (
    <View style={styles.row}>
      <TouchableOpacity
        style={[styles.toggle, { backgroundColor: trackColor }]}
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={status.playing ? 'Pause' : 'Play'}
      >
        <Ionicons name={status.playing ? 'pause' : 'play'} size={16} color={color} />
      </TouchableOpacity>
      <View style={[styles.track, { backgroundColor: trackColor }]}>
        <View style={[styles.progress, { width: `${progress * 100}%`, backgroundColor: color }]} />
      </View>
      <Text style={[styles.time, { color }]}>{formatDuration(shownMs)}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    width: 200,
    paddingVertical: 2
  },
  toggle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center'
  },
  track: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    marginHorizontal: 10,
    overflow: 'hidden'
  },
  progress: {
    height: '100%',
    borderRadius: 2
  },
  time: {
    fontFamily: fonts.regular,
    fontSize: 12,
    fontVariant: ['tabular-nums']
  }
});
