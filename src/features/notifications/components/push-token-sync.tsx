import React from 'react';

import { canAccessProtectedRoutes, useAuth } from '@features/auth';
import { useFcmToken } from '@features/auth/hooks/use-fcm-token';
import { apiFetch } from '@shared/services/api';

// Saves the device push token for every signed-in session, not only at the login call:
// on iOS the APNs token often arrives after Login is tapped, restored sessions never log in,
// and FCM rotates tokens.
export function PushTokenSync() {
  const { authPhase, isHydrated, session } = useAuth();
  const signedIn = isHydrated && canAccessProtectedRoutes(authPhase);
  const fcmToken = useFcmToken(signedIn);
  const userKey = session?.user?.id ?? null;
  const savedRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!signedIn || !fcmToken) {
      return;
    }

    const key = `${userKey}:${fcmToken}`;
    if (savedRef.current === key) {
      return;
    }

    savedRef.current = key;
    apiFetch('/api/v1/profile/fcm-token', {
      body: { fcm_token: fcmToken } as unknown as BodyInit,
      method: 'PUT',
    }).catch((error) => {
      savedRef.current = null;
      console.warn('[push] Unable to save the FCM token.', error);
    });
  }, [fcmToken, signedIn, userKey]);

  return null;
}
