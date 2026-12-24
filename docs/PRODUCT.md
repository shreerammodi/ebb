# Product

## Register

product

## Users

Competitive debaters and judges flowing rounds in real time. They are at a
laptop mid-round, under time pressure, often typing while listening to a speech.
The job to be done is capturing arguments, responses, and their relationships
fast and accurately, then reviewing or exporting the flow afterward. Secondary
context: prepping and reopening past flows from the start screen between rounds.

## Product Purpose

Ebb is a local-first, privacy-centric, keyboard-first tool for flowing debate
rounds. There is no backend, no account, and no telemetry, and it works with no
network at all. Sharing a flow with a partner is the one networked feature: it
is opt-in, off by default, and reaches only the peers you invite. It exists to
be a purpose-built
instrument for flowing, faster and more precise than a spreadsheet or paper,
with debate-native structure (sides, columns per speech, response numbering,
drops, extensions). Success is a debater reaching for it instead of Excel
because it is quicker, never loses data, provides novel and useful features
that enhance their debate experience.

## Brand Personality

Fast, precise, invisible. The tool is an instrument, not a destination: it
should feel like a competition-grade keyboard app that rewards mastery and
disappears into the task. Voice is terse and expert; confidence comes from
speed, density, and correctness rather than decoration or hand-holding.

## Anti-references

- **Generic SaaS dashboard** - no card grids, gradient hero-metric panels, or
  marketing chrome. This is not a startup template.
- **Heavy / chrome-laden UI** - no toolbar thickets, modal-heavy flows, or
  mouse-first affordances that slow flowing. Chrome stays minimal; the flow grid
  is the page.
- **Colorful / playful** - color is reserved and meaningful
  (Aff/Neg/selection/status), never decorative. No playful accents or rainbow
  data viz.

## Design Principles

- **Speed is the feature.** Every interaction is reachable and fast from the
  keyboard; the grid responds instantly and never blocks on a speech.
- **Reserved, meaningful color.** Blue = Aff, Red = Neg, violet = selection,
  plus status hues. Color always encodes information; it is never spent on
  decoration.
- **Spreadsheet-tight, not document-soft.** Dense, gridded, legible at a glance.
  The surface reads as a precision instrument, not a doc editor or a card
  dashboard.
- **The tool disappears.** Chrome recedes so the flow is the only thing
  competing for attention mid-round. Non-intrusive controls, no nagging.
- **Local-first and lossless.** No telemetry, no accounts, no backend. It cannot
  phone home. Every flow is a file on the user's own disk, and the app never
  requires a network to open, edit, or save one. The user trusts it with a round
  because it cannot lose data and never talks to anyone uninvited.
- **Consent, not abstinence.** A flow leaves the machine only when the user
  sends it somewhere: an export they choose, or a peer they invite. Shared
  editing sits behind a master switch that is off by default, and the off state
  is proven by test, not promised.
- **A shared round is honest about the one loss it can cause.** Solo, nothing
  is ever lost. Sharing adds exactly one case: a partner deleting a row buries
  a write made at the same moment on the same row. Resurrecting the text would
  leave that column offset by one below the deletion and read as a bug, so the
  delete wins and the buried text is reported instead. It is the one loss a
  debater cannot see, so the app never keeps quiet about it.

## Accessibility & Inclusion

- **WCAG AA contrast** for all text (body >=4.5:1, large text >=3:1). No
  light-gray body text on tinted near-white.
- **Full keyboard operability** - every action reachable without a mouse; a core
  product value, not an add-on.
- **Color-blind safe** - Aff/Neg and status are never distinguished by hue
  alone; pair with text, position, labels, or borders so meaning survives
  without color.
- Motion stays subtle and purposeful; honor `prefers-reduced-motion` where
  motion is used.
