// Invented pictures in the demo: ids used in the demo transcripts. The app maps them to bundled
// files (src/features/chat/demoPictures.ts), as the client code must not load assets itself.
export const DEMO_PICTURE = {
  checkout: "demo-checkout",
  csv: "demo-csv",
  whiteboard: "demo-whiteboard",
} as const;

/** The bridge's cap per picture. */
export const DEMO_MAX_BYTES = 10 * 1024 * 1024;
