# Herdr Chat design system

The look in one line: a quiet neutral app with one indigo accent. Color means state, and
everything else is grey. Type is Geist for UI and Geist Mono for code.

Everything below is defined in `src/theme/tokens.ts`. `npm run gen:theme` renders that file to
`src/theme/theme.generated.css`, and `src/theme/tokens.test.ts` fails if the CSS is out of date
or if a text/background pair falls under WCAG contrast. Never write a hex color in a component.

## Color

Use the Tailwind classes Uniwind generates from the palette (`bg-surface`, `text-fg-muted`,
`border-border`). They switch with the theme. Where a prop needs a raw value (an icon color, a
native `thumbColor`), use `useColors()` from `src/theme/appearance.ts`.

| Token | Use |
|---|---|
| `screen` | Page background. Status and navigation bars sit on it. |
| `surface`, `surface-2`, `surface-3` | Cards; fields and segmented tracks; pressed states. |
| `border`, `border-strong`, `separator` | Card outlines; focused fields; hairlines between rows. |
| `fg`, `fg-muted`, `fg-subtle`, `fg-inverse` | Primary text; secondary text; hints and timestamps; text on `fg`. |
| `accent`, `accent-fg`, `accent-soft`, `accent-text` | Primary buttons; text on them; selected rows; links and accent text on `screen`. |
| `working`, `done`, `blocked`, `error`, `idle` | Agent state. Each has `-soft` (chip background) and `-text` (readable on `screen` and on its `-soft`). |
| `control`, `thumb` | The selected segment of a segmented control; the switch thumb. |
| `bubble`, `bubble-fg` | The person's own chat messages. |
| `code-bg`, `code-fg`, `inline-code-bg`, `hl-*` | Code blocks, inline code, syntax colors. |
| `diff-add-*`, `diff-del-*` | Diff lines. |
| `backdrop` | Behind sheets. |

State colors carry meaning: amber `blocked` is shown as "Needs you" and is the only color that
asks for action. Never use a state color for decoration.

Dark is not inverted light. It has its own values (accent `#6366F1`, `accent-text` `#A5A8FB`)
because the light accent is too dark to read on near-black.

## Type

Always use `<Text variant=… weight=… tone=…>` from `src/ui`. It picks the bundled font file for
the weight. Every weight is a separate font family (`Geist-Medium` and so on), so Android never
fakes bold. **Never use `font-medium`, `font-semibold` or `font-bold` on their own.** Use
`font-ui`, `font-ui-medium`, `font-ui-semibold`, `font-ui-italic`, `font-code` or
`font-code-medium`, which set the family and the weight together.

| Role | Size / line (dp) | Use |
|---|---|---|
| `micro` | 11 / 14 | Badges, counters |
| `caption` | 12 / 16 | Timestamps, footnotes |
| `label` | 13 / 18 | Section headers, field labels, row subtitles |
| `body` | 15 / 22 | Default text, chat prose |
| `headline` | 17 / 23 | Row titles, app bar titles |
| `title` | 21 / 27 | Screen titles |
| `display` | 28 / 34 | The welcome screen only |
| `code` | 12.5 / 18 | Code, terminal output, paths |

The text-size setting (Small 0.92, Default 1, Large 1.1, Largest 1.22) rewrites the `--text-*`
CSS variables at runtime through `Uniwind.updateCSSVariables`, so every `text-*` class scales.
The system font scale applies on top of it, capped by `maxFontSizeMultiplier={1.6}`. If you size
something from text, such as a row height, use `useTypeScale()` and never a hard-coded number.

## Space, shape, motion

- Spacing uses the Tailwind 4 dp grid. Screen gutters are `px-4` (16). Card padding is `p-4`.
  Gaps between sections are `gap-6` or `gap-7`. Gaps inside a group are `gap-2` to `gap-4`.
- Radii: `xs` 4, `sm` 6, `md` 10 (fields, code blocks), `lg` 14 (cards), `xl` 20 (sheets,
  bubbles), `full` for buttons and chips.
- Elevation: flat. Separate layers with surface steps and hairline borders. The only shadow
  is the selected segment's `shadow-sm`; sheets sit on the `backdrop`. The app bar gets a hairline once content
  scrolls under it.
- Motion: `fast` 120 ms (press feedback), `base` 200 ms (sheets, fades), `slow` 320 ms. Animate
  only transform and opacity, with Reanimated.

## Rules

1. Touch targets are at least 44 dp (`TOUCH`). Smaller visuals get `hitSlop`.
2. No layout jumps. Skeletons have the size of what replaces them. Rows keep their height when
   status text changes. Use `numberOfLines` on anything that comes from an agent.
3. Safe areas come from `Screen`/`AppBar` and are never hand-padded. The screen background
   continues under the edge-to-edge status and navigation bars.
4. Wide layout starts at 700 dp (`WIDE_BREAKPOINT`, `useIsWide()`). It shows the list pane
   (380 dp) and the detail pane. Screens must not assume they fill the window.
5. Haptics go through `haptic()` in `src/lib/haptics.ts`, which respects the setting. Use `tap`
   for presses, `select` for toggles and segment changes, and `success`, `warning` or `error`
   for outcomes.
6. Icons are lucide, imported one file each through `src/ui/icons.ts`. Add new ones there.
   Size 20 in rows and bars, 16 inline.
7. Copy is plain and short and names the real thing: "Pair a computer", not "Add endpoint".

## Primitives (`src/ui`)

`Text`, `Button` (primary, secondary, ghost, danger, contrast; sizes md and sm), `IconButton`,
`ListRow` and `ListSection`, `Card`, `Chip`, `StatusDot` and `StatusChip`, `Banner`, `Skeleton`
and `SkeletonRow`, `Segmented`, `Switch`, `TextField`, `EmptyState`, `Sheet` (a bottom sheet,
centered on wide screens), and `Screen` and `AppBar`.
