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
| `working`, `done`, `blocked`, `error`, `idle` | Agent state. Each has `-soft` (chip background) and `-text` (readable on `screen` and on its `-soft`). `blocked-fg` is text on a solid `blocked` fill (the hidden list's count badge). |
| `control`, `thumb` | The selected segment of a segmented control; the switch thumb. |
| `bubble`, `bubble-fg` | The person's own chat messages. |
| `code-bg`, `code-fg`, `inline-code-bg`, `hl-*` | Code blocks, inline code, syntax colors. |
| `diff-add-*`, `diff-del-*` | Diff lines. |
| `backdrop` | Behind sheets. |
| `scrim` | Over a thumbnail while it uploads or failed; behind the viewer's controls. |
| `viewer`, `viewer-fg`, `viewer-control` | The picture viewer's background (black in both themes) and its text and icons; the upload ring's track. |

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
   and the detail pane. The list is 380 dp (`LIST_PANE_WIDTH`) until the person drags the line
   between the panes: 280 dp at least, and never so wide that the detail pane gets under
   360 dp. A double tap on the line restores 380, and letting go well left of the minimum
   (under 200 dp) hides the list. The toggle at the top left of an open agent's header hides
   and shows it. Screens must not assume they fill the window. From 720 dp a second agent can
   sit right of the first: each pane keeps 360 dp, the line between them is the same line (same
   grip, same grab rule, double tap for halves), and the list narrows to fit beside both (280 dp
   at least) or steps aside while the second pane is open. Only offer "beside" where it fits.
5. Haptics go through `haptic()` in `src/lib/haptics.ts`, which respects the setting. Use `tap`
   for presses, `select` for toggles and segment changes, and `success`, `warning` or `error`
   for outcomes.
6. Icons are lucide, imported one file each through `src/ui/icons.ts`. Add new ones there.
   Size 20 in rows and bars, 16 inline.
7. Copy is plain and short and names the real thing: "Pair a computer", not "Add endpoint".
8. The list stays quiet: color already says the state and the priority, so no labels or counts
   repeat it. A space header is avatar, name and git only (the agent count is spoken, not
   shown), and the All / Needs you / Unread chips are off unless List options turns them on.
   The spaces view is the exception: its rows stand for agents that aren't listed, so each says
   in words what they are doing ("1 needs you · 2 working").

## The agent header

An open agent whose space the desktop knows gets the space bar (`src/features/shell/SpaceBar.tsx`)
instead of a title:

- **Top row**: the lead button (back on a phone, the list toggle on a wide screen, an X that
  closes the second pane in the second pane), the space's avatar and name with the list header's
  rules (high priority tinted, lowered dimmed, `repo · branch` and ahead/behind only where
  unusual), and the view's actions on the right. Where two panes fit and the second is closed,
  the first pane's actions start with a quiet split button (`fg-muted`) that opens the space's
  most urgent other agent beside it; it is absent when the space has no other agent.
- **Tabs**: one per agent of the space, helpers right after their parent with a `↳` mark. A tab
  is the state dot, the title (cut at 240 dp) and the unread dot. The open tab is `fg` semibold
  over a 2 dp accent line; the others are `fg-muted`. The strip scrolls sideways and keeps the
  open tab in view, always stopping where a tab starts, so its left edge never shows half a tab;
  an edge that cuts a tab fades it out over 48 dp, and an edge that cuts nothing doesn't fade.
  Scrolled past the first tab with no tab cut, the left edge casts a soft 10 dp `border-strong`
  shadow (a half ellipse, fading out toward the top and bottom), so the hidden tabs still show without
  dimming any text or thickening a pane line.
  Next to another pane, a cut-off tab never reads as the neighbour's. The order never follows
  state, so a tab never moves under the finger. When the bridge can start terminals, a
  `fg-muted` + (New terminal, 44 dp) is pinned at the strip's right end, outside the scrolling
  tabs, which fade out under it; without that feature the tabs take the full width.
- A terminal that runs no agent (a shell started from the phone) has a small terminal glyph in
  the dot's place, in tabs and in list rows, and no label: its status line says "No agent
  running".
- The bar always ends in a hairline (the tabs need a floor). It turns `border-strong` once
  content scrolls under it.

An agent in no known space keeps the plain bar: title, state chip and "space · tab".

While the list is hidden, the toggle carries an amber badge (`blocked` with `blocked-fg`) with the
number of agents that need the person, the open one left out.

## Pictures

- **Composer**: thumbnails are 64 dp with a 22 dp remove button (44 dp touch area) on their
  corner, in a row above the field. Uploading shows a ring on `scrim`; failed adds an `error`
  edge and a retry mark. The note above the composer says why Send waits.
- **Feed**: the person's pictures sit above their bubble, right-aligned, 168 dp for one and
  104 dp tiles for more (2 by 2 for four). A picture that can't be shown is a `surface-2` tile
  with a `fg-subtle` icon, never an error.
- **Viewer**: `viewer` black in both themes, light status bar, controls on `scrim` so they show
  over a white screenshot.

## Primitives (`src/ui`)

`Text`, `Button` (primary, secondary, ghost, danger, contrast; sizes md and sm), `IconButton`,
`ListRow` and `ListSection`, `Card`, `Chip`, `StatusDot` and `StatusChip`, `Banner`, `Skeleton`
and `SkeletonRow`, `Segmented`, `Switch`, `TextField`, `EmptyState`, `Sheet` (a bottom sheet,
centered on wide screens), and `Screen` and `AppBar` (its `lead` slot takes the list toggle in
the back button's place).
