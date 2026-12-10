# Poster theme contrast verification

Measured using the WCAG 2.2 relative-luminance contrast formula against Poster ground `#0B34B5`.

| Token | Foreground | Contrast | Result for 0.75rem normal text |
|---|---:|---:|---|
| `--ink` | `#F4F2EA` | 8.62:1 | PASS (>= 4.5:1) |
| `--ink-2` | `#B4C0EE` | 5.39:1 | PASS (>= 4.5:1) |
| `--ink-3` (revised) | `#A6B5EB` | 4.80:1 | PASS (>= 4.5:1) |

The previous `--ink-3` value `#7A8FD0` measured 3.07:1 and did not meet the normal-text threshold. It has been lightened to `#A6B5EB`. This is a deliberate small-label accessibility correction; the primary ink and ink-2 palette values remain unchanged.

Method: WCAG relative luminance, sRGB linearisation, contrast ratio `(Llighter + 0.05) / (Ldarker + 0.05)`.
