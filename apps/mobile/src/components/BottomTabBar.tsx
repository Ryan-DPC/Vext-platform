import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '../theme/colors';

export type MobileTab = 'qr' | 'social' | 'profile';

interface BottomTabBarProps {
  activeTab: MobileTab;
  onSelect: (tab: MobileTab) => void;
  pendingRequestsCount?: number;
}

export const BottomTabBar: React.FC<BottomTabBarProps> = ({
  activeTab,
  onSelect,
  pendingRequestsCount = 0
}) => {
  const insets = useSafeAreaInsets();

  const handlePress = (tab: MobileTab) => {
    try {
      void Haptics.selectionAsync();
    } catch {
      // Haptics unavailable on web
    }
    onSelect(tab);
  };

  const items: {
    key: MobileTab;
    label: string;
    icon: keyof typeof Ionicons.glyphMap;
    activeIcon: keyof typeof Ionicons.glyphMap;
    badge?: number;
  }[] = [
    { key: 'qr', label: 'QR / 3-3', icon: 'qr-code-outline', activeIcon: 'qr-code' },
    {
      key: 'social',
      label: 'Social',
      icon: 'people-outline',
      activeIcon: 'people',
      badge: pendingRequestsCount
    },
    { key: 'profile', label: 'Profil', icon: 'person-circle-outline', activeIcon: 'person-circle' }
  ];

  return (
    <View style={[styles.wrapper, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      <View style={styles.bar}>
        {items.map((item) => {
          const active = activeTab === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              style={[styles.tab, active && styles.tabActive]}
              onPress={() => handlePress(item.key)}
              activeOpacity={0.8}
            >
              <View style={styles.iconWrap}>
                <Ionicons
                  name={active ? item.activeIcon : item.icon}
                  size={22}
                  color={active ? colors.pink : colors.textSecondary}
                />
                {item.badge && item.badge > 0 ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{item.badge > 99 ? '99+' : item.badge}</Text>
                  </View>
                ) : null}
              </View>
              <Text style={[styles.label, active && styles.labelActive]}>{item.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    paddingHorizontal: 16,
    paddingTop: 6,
    backgroundColor: colors.bgPrimary
  },
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.bgCard,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 6
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 16,
    gap: 3
  },
  tabActive: {
    backgroundColor: 'rgba(255, 126, 179, 0.14)'
  },
  iconWrap: {
    position: 'relative'
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -10,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: colors.pink,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4
  },
  badgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '800'
  },
  label: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary
  },
  labelActive: {
    color: colors.pink,
    fontWeight: '800'
  }
});
