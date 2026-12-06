import { useTranslation } from "react-i18next";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";

export default function App() {
  const { t } = useTranslation("common");

  return (
    <View style={styles.container}>
      <Text>{t("welcome")}</Text>
      <FlatList
        data={["one", "two"]}
        keyExtractor={(item) => item}
        renderItem={({ item }) => <Text>{item}</Text>}
      />
      <Pressable onPress={() => {}}>
        <Text>Continue</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
});
