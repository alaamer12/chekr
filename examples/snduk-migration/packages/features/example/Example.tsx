import { useTranslation } from "react-i18next";
import { Stack, Text, XStack, YStack } from "tamagui";

export function Example() {
  const { t } = useTranslation("common");

  return (
    <YStack>
      <XStack>
        <Text>{t("welcome")}</Text>
      </XStack>
      <Stack>
        <Text>{t("continue")}</Text>
      </Stack>
    </YStack>
  );
}
