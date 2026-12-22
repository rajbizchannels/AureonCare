import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider } from '@/context/SessionContext';
import { RootNavigator } from '@/navigation/RootNavigator';
import { BiometricGate } from '@/components/BiometricGate';
import { UpdateBanner } from '@/components/UpdateBanner';
import { ThemeProvider, useTheme } from '@/theme';

/** Light icons on the dark scheme, dark icons on the light one. */
const ThemedStatusBar: React.FC = () => {
  const { scheme } = useTheme();
  return <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />;
};

export default function App() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <SessionProvider>
          <ThemedStatusBar />
          <BiometricGate>
            <RootNavigator />
          </BiometricGate>
          <UpdateBanner />
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
