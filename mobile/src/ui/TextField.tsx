import type { ReactNode, Ref } from "react";
import { TextInput, View, type TextInputInstance, type TextInputProps } from "react-native";

import { cn } from "@/lib/cn";
import { useColors, useTypeScale } from "@/theme/appearance";
import { fonts } from "@/theme/tokens";
import { Text } from "./Text";

export interface TextFieldProps extends TextInputProps {
  label?: string;
  error?: string | null;
  /** Something inside the field on the right (a paste button). */
  trailing?: ReactNode;
  mono?: boolean;
  className?: string;
  ref?: Ref<TextInputInstance>;
}

export function TextField({ label, error, trailing, mono, className, style, ref, ...props }: TextFieldProps) {
  const colors = useColors();
  const type = useTypeScale();
  return (
    <View className={cn("gap-1.5", className)}>
      {!!label && (
        <Text variant="label" weight="medium" tone="muted">
          {label}
        </Text>
      )}
      <View className={cn("min-h-12 flex-row items-center rounded-md border bg-surface-2 pl-3.5", trailing ? "pr-1" : "pr-3.5", error ? "border-error" : "border-border")}>
        <TextInput
          ref={ref}
          placeholderTextColor={colors["fg-subtle"]}
          selectionColor={colors.accent}
          cursorColor={colors.accent}
          {...props}
          style={[
            { flex: 1, color: colors.fg, fontFamily: mono ? fonts.mono : fonts.regular, fontSize: mono ? type.code.size + 1 : type.body.size, paddingVertical: 10 },
            style,
          ]}
        />
        {trailing}
      </View>
      {!!error && (
        <Text variant="label" tone="error">
          {error}
        </Text>
      )}
    </View>
  );
}
