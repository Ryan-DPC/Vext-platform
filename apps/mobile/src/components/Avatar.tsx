import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';
import { FriendStatus } from '../types/vext';
import { DEFAULT_API_URL, getInitials, resolveAssetUrl } from '../utils/qrAuth';

interface AvatarProps {
  uri?: string | null;
  username: string;
  size?: number;
  status?: FriendStatus;
  serverUrl?: string;
}

export const Avatar: React.FC<AvatarProps> = ({
  uri,
  username,
  size = 44,
  status,
  serverUrl = DEFAULT_API_URL
}) => {
  const styles = useStyles();
  const { colors } = usePrefs();
  const resolved = resolveAssetUrl(uri, serverUrl);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [resolved]);

  const showImage = Boolean(resolved && !imgFailed);
  const dotSize = Math.max(10, Math.round(size * 0.26));

  const dotColor =
    status === 'in-game' ? colors.pink : status === 'online' ? colors.green : colors.textMuted;

  return (
    <View style={[styles.wrapper, { width: size, height: size }]}>
      {showImage ? (
        <Image
          source={{ uri: resolved! }}
          onError={() => setImgFailed(true)}
          style={[styles.image, { width: size, height: size, borderRadius: size / 2 }]}
        />
      ) : (
        <View
          style={[
            styles.fallback,
            {
              width: size,
              height: size,
              borderRadius: size / 2
            }
          ]}
        >
          <Text style={[styles.initials, { fontSize: Math.max(12, Math.round(size * 0.36)) }]}>
            {getInitials(username)}
          </Text>
        </View>
      )}

      {status && (
        <View
          style={[
            styles.statusDot,
            {
              width: dotSize,
              height: dotSize,
              borderRadius: dotSize / 2,
              backgroundColor: dotColor
            }
          ]}
        />
      )}
    </View>
  );
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
  wrapper: {
    position: 'relative'
  },
  image: {
    backgroundColor: colors.bgSurface
  },
  fallback: {
    backgroundColor: colors.bgSurface,
    borderWidth: 1.5,
    borderColor: colors.borderPink,
    alignItems: 'center',
    justifyContent: 'center'
  },
  initials: {
    color: colors.pink,
    fontFamily: fonts.bold
  },
  statusDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    borderWidth: 2,
    borderColor: colors.bgPrimary
  }
})
);
