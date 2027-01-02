import { createContext, useContext } from 'react';
import { Platform } from 'react-native';
import type { PermissionResponse } from 'expo-location';
import type { ApiError } from './api';
import type { BackgroundResult } from './background-permission';
import { driverLocationDiagnostics, type DriverLocationDiagnostics } from './driver-location-diagnostics';
import type { PresenceState } from './driver-presence';
import type { Order } from './model';

export type DriverWork = {
  order: Order | null;
  orders: Order[];
  known: boolean;
  error?: string;
  tracking: 'idle' | 'off' | 'starting' | 'sharing';
  diagnostics: DriverLocationDiagnostics;
  reload: () => Promise<void>;
  update: (order: Order) => void;
  permission: PermissionResponse | null;
  requestPermission: () => Promise<PermissionResponse>;
  prepareTracking: () => Promise<boolean>;
  presenceState: PresenceState | 'permission_denied';
  presencePending: boolean;
  presenceError?: string | ApiError;
  presenceConsentAccepted: boolean;
  enablePresence: () => Promise<void>;
  disablePresence: () => Promise<void>;
  backgroundGranted: boolean | null;
  requestBackgroundTracking: () => Promise<BackgroundResult>;
};

export const emptyWork: DriverWork = {
  order: null,
  orders: [],
  known: false,
  tracking: 'idle',
  diagnostics: driverLocationDiagnostics(null, null, null, Platform.OS),
  reload: async () => {},
  update: () => {},
  permission: null,
  requestPermission: async () => ({
    granted: false,
    canAskAgain: true,
    expires: 'never',
    status: 'undetermined',
  } as PermissionResponse),
  prepareTracking: async () => false,
  presenceState: 'offline',
  presencePending: false,
  presenceConsentAccepted: false,
  enablePresence: async () => {},
  disablePresence: async () => {},
  backgroundGranted: null,
  requestBackgroundTracking: async () => 'unavailable',
};

export const DriverWorkContext = createContext<DriverWork>(emptyWork);
export const useDriverWork = () => useContext(DriverWorkContext);
