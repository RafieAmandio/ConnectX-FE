import { useLocalSearchParams } from 'expo-router';

import { UserProfileScreen } from '@features/profile';

export default function UserProfileRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <UserProfileScreen userId={String(id)} />;
}
