import { Tabs } from 'expo-router';
import { View, Platform, StyleSheet, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import { Colors } from '../../src/constants/colors';

function renderTabIcon(
  activeName: IoniconsIconName,
  inactiveName: IoniconsIconName,
  focused: boolean,
  color: ColorValue
) {
  return (
    <View style={[styles.iconPill, focused && styles.iconPillActive]}>
      <Ionicons
        name={focused ? activeName : inactiveName}
        size={20}
        color={color}
      />
    </View>
  );
}

export default function TabLayout() {
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerStyle: {
          backgroundColor: Colors.light.primary,
        },
        headerTintColor: '#FFFFFF',
        headerTitleStyle: {
          fontWeight: '700',
          fontSize: 18,
        },
        tabBarActiveTintColor: Colors.light.primary,
        tabBarInactiveTintColor: Colors.light.textMuted,
        tabBarHideOnKeyboard: true,
        tabBarIconStyle: {
          width: 56,
          height: 32,
        },
        tabBarStyle: {
          backgroundColor: '#FFFFFF',
          borderTopColor: Colors.light.border,
          height:
            Platform.OS === 'android'
              ? 66 + insets.bottom
              : 60 + Math.max(insets.bottom, 10),
          paddingBottom:
            Platform.OS === 'android'
              ? insets.bottom > 0
                ? insets.bottom + 6
                : 8
              : Math.max(insets.bottom, 8),
          paddingTop: 6,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
          marginTop: 2,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Home',
          headerTitle: 'CampusShare',
          tabBarIcon: ({ focused, color }) =>
            renderTabIcon('home', 'home-outline', focused, color),
        }}
      />
      <Tabs.Screen
        name="search"
        options={{
          title: 'Search',
          headerTitle: 'Search',
          tabBarIcon: ({ focused, color }) =>
            renderTabIcon('search', 'search-outline', focused, color),
        }}
      />
      <Tabs.Screen
        name="create"
        options={{
          title: 'Create',
          headerTitle: 'Create',
          tabBarIcon: ({ focused, color }) =>
            renderTabIcon('add-circle', 'add-circle-outline', focused, color),
        }}
      />
      <Tabs.Screen
        name="messages"
        options={{
          title: 'Messages',
          headerTitle: 'Messages',
          tabBarIcon: ({ focused, color }) =>
            renderTabIcon(
              'chatbubble-ellipses',
              'chatbubble-ellipses-outline',
              focused,
              color
            ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          headerTitle: 'Profile',
          tabBarIcon: ({ focused, color }) =>
            renderTabIcon('person', 'person-outline', focused, color),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconPill: {
    width: 48,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillActive: {
    backgroundColor: '#EFF6FF',
    borderColor: Colors.light.primary,
  },
});
