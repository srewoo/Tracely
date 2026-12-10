# Tracely design contract

The side panel is a developer tool used at 320–420px wide, next to code. It is for scanning results quickly, so every rule here favours density, one reading axis, and quiet surfaces. Tokens live in `extension/src/panel/theme.css`; this file says how to use them. It refines the global UI design guide for this product.

## Tokens

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#F4F6F8` | `#15191E` | Page |
| `--surface` | `#FFFFFF` | `#1C2127` | Raised areas: lists, sheets, the run header. Dark mode: closer means lighter. |
| `--surface-2` | `#EEF1F4` | `#232932` | Chips, hover, skeletons, captions |
| `--border` | slate at 9% | white at 8% | Hairlines between and around surfaces |
| `--border-strong` | slate at 16% | white at 14% | Chip buttons, tags, menus |
| `--border-input` | `#86919E` | `#69737F` | Input and select edges (3:1 against the surface) |
| `--text` / `--text-muted` / `--text-faint` | | | Body / secondary / line numbers. Muted and faint stay at 4.5:1 or better. |
| `--accent` | `#3B6FD8` | `#7FA6EE` | The one accent: primary action, selected tab, links, focus |
| `--sev-*` | | | Severity bars only |
| `--danger` | | | Errors, destructive actions, outdated findings |

- **Type:** system UI sans for text, `--mono` for code, paths, commits and model IDs. Sizes 11, 12, 13 (body), 14, 16. No uppercase labels and no wide letter spacing. Numbers are tabular.
- **Spacing:** 4, 8, 12, 16, 24 (`--space-*`). Use 4–8 between a label and its value, 12 inside a block, and 24 between sections.
- **Radii:** 4 for chips and tags, 6 for controls, 8 for surfaces, 12 for the sheet's top corners.
- **Control height:** 32px minimum for anything clickable, and 38–40 for the one main action. Inline text links are at least 24px.

## Layout

- Use one left axis at 12px from the panel edge, inside the sheet as well. Centering is only for the start-up and health screens.
- The header is one row and scrolls away. Only the tabs stay pinned.
- Each view has one primary button. The floating "New analysis" button is it, except inside the sheet, where Start is the primary button.
- Put the results first. Explanations of how a run went go in a closed disclosure below them.
- Findings are one list on one surface, separated by hairlines.
- Put rare or advanced options behind a disclosure, and make its summary say what is inside ("4 of 5 on", "More filters (1 on)").

## Banned here

- Colored stripes on the edge of a card or row. Severity has its own glyph and word.
- A separate shadowed or rounded card for each item in a list.
- Uppercase, wide-tracked section labels.
- Pill-shaped chips, glow, gradients, glass, and decorative emoji or symbols in labels.
- Status dots that mark no real state.
- Icon-only buttons, except for universally known ones (settings gear) that have a label and tooltip.
- Long explanations in labels. Labels are one line; detail goes in a tooltip or disclosure.

## States

- **Empty:** say why it is empty and what fills it.
- **Loading:** show placeholder blocks in the screen's shape. Short inline waits ("Estimating scope…") are text.
- **Error:** say what failed and the next step.
- **Disabled primary button:** say why, next to it.

## Motion

- Use 120ms colour transitions on hover and focus, and a 1px press on buttons.
- The sheet rises in 160ms.
- Nothing loops.
- `prefers-reduced-motion` turns all of it off.
