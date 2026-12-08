import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useState } from "react";

export function useExample() {
  const [value, setValue] = useState("");

  const load = useCallback(async () => {
    const stored = await AsyncStorage.getItem("example");
    setValue(stored ?? "");
  }, []);

  return { value, load };
}
