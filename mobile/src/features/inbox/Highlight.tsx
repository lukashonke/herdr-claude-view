import { Text, type TextProps } from "@/ui/Text";
import type { Range } from "./model";

/** One line of text with the search's matches marked. */
export function Highlight({ text, ranges, ...props }: TextProps & { text: string; ranges: readonly Range[] }) {
  if (ranges.length === 0)
    return (
      <Text numberOfLines={1} {...props}>
        {text}
      </Text>
    );
  const parts: React.ReactNode[] = [];
  let at = 0;
  ranges.forEach(([s, e], i) => {
    if (s > at) parts.push(text.slice(at, s));
    parts.push(
      <Text key={i} variant={props.variant} weight={props.weight} mono={props.mono} tone="accent" className="bg-accent-soft">
        {text.slice(s, e)}
      </Text>,
    );
    at = e;
  });
  if (at < text.length) parts.push(text.slice(at));
  return (
    <Text numberOfLines={1} {...props}>
      {parts}
    </Text>
  );
}
