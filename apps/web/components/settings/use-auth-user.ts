'use client';
import { useEffect, useState } from 'react';
import type { AuthStatus, AuthUser } from '@crewfloor/shared';
import { useWorkspace } from '../shell/workspace';

/** The signed-in user with their role (#66); undefined until `/auth/status` answers. */
export function useAuthUser() {
  const { request } = useWorkspace();
  const [user, setUser] = useState<AuthUser | undefined>();
  useEffect(() => {
    request('/auth/status').then(
      (status: AuthStatus) => setUser(status.user),
      () => setUser(undefined),
    );
  }, [request]);
  return user;
}
