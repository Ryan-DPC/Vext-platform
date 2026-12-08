import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { createThemedStyles, usePrefs } from '../context/PreferencesContext';
import { fonts } from '../theme/typography';

export type MobileTab = 'social' | 'auth' | 'settings';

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
  const styles = useStyles();
  const { colors, t } = usePrefs();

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
    {
      key: 'social',
      label: t.tabs.social,
      icon: 'people-outline',
      activeIcon: 'people',
      badge: pendingRequestsCount
    },
    {
      key: 'auth',
      label: t.tabs.auth,
      icon: 'shield-checkmark-outline',
      activeIcon: 'shield-checkmark'
    },
    { key: 'settings', label: t.tabs.settings, icon: 'settings-outline', activeIcon: 'settings' }
  ];

  return (
    <View style={[styles.wrapper, { paddingBottom: Math.max(insets.bottom, 10) }]}>
      <View style={styles.bar} accessibilityRole="tablist">
        {items.map((item) => {
          const active = activeTab === item.key;
          return (
            <TouchableOpacity
              key={item.key}
              style={[styles.tab, active && styles.tabActive]}
              onPress={() => handlePress(item.key)}
              activeOpacity={0.8}
              accessibilityRole="tab"
              accessibilityLabel={item.label}
              accessibilityState={{ selected: active }}
            >
              <View>
                <Ionicons
                  name={active ? item.activeIcon : item.icon}
                  size={24}
                  color={active ? colors.textPrimary : colors.textSecondary}
                />
                {item.badge && item.badge > 0 ? (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{item.badge > 99 ? '99+' : item.badge}</Text>
                  </View>
                ) : null}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
};

const useStyles = createThemedStyles((colors) =>
  StyleSheet.create({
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
      paddingVertical: 12,
      borderRadius: 16
    },
    tabActive: {
      backgroundColor: colors.bgSurface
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
      color: colors.onAccent,
      fontSize: 10,
      fontFamily: fonts.bold
    }
  })
);
