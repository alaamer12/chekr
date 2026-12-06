import { Text as RNText } from "react-native";

export function Text(props: React.ComponentProps<typeof RNText>) {
  return <RNText {...props} />;
}
